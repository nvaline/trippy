import { Injectable, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import {
  ChatMessage,
  ExperienceMember,
  Idea,
  ItineraryAttendee,
  ItineraryItem,
  defaultEndTime,
  experienceDays,
  timeToMinutes,
} from '../dashboard/experience';

export interface ItineraryDay {
  date: string;
  items: ItineraryItem[];
}

export interface TimelinePhoto {
  id: string;
  url: string;
  caption: string | null;
  storagePath: string;
  uploadedBy: string;
}

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
// Comfortably longer than any plausible session. The store lives as long as
// ExperienceDetailComponent, which is the shell for all five tabs and is not
// destroyed by switching between them — at the previous one-hour TTL, leaving
// the app open on a trip page (the exact thing it's for) turned every timeline
// thumbnail into a broken image until a full reload.
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 12;

export type PendingConflict =
  | {
      kind: 'create';
      date: string;
      startTime: string;
      endTime: string;
      title: string;
      private: boolean;
      inviteeIds: string[];
      sourceIdeaId?: string;
      conflicts: ItineraryItem[];
    }
  | { kind: 'join'; itemId: string; conflicts: ItineraryItem[] }
  | { kind: 'acceptInvite'; itemId: string; attendeeId: string; conflicts: ItineraryItem[] };

const DEFAULT_DURATION_MINUTES = 60;

interface ItineraryItemRow {
  id: string;
  title: string;
  item_date: string;
  start_time: string;
  end_time: string;
  is_private: boolean;
  created_by: string;
  source_idea_id: string | null;
  itinerary_item_attendees: { id: string; user_id: string; status: 'pending' | 'accepted' }[];
}

const ITINERARY_ITEM_SELECT =
  'id, title, item_date, start_time, end_time, is_private, created_by, source_idea_id, itinerary_item_attendees ( id, user_id, status )';

interface IdeaRow {
  id: string;
  body: string;
  suggested_by: string;
  idea_votes: { user_id: string }[];
}

/**
 * Holds state shared across an experience's tabs (Chat/Itinerary/Ideas/etc.),
 * which are now separate lazy-loaded routed components. Provided per
 * ExperienceDetailComponent instance, so it's scoped to one experience.
 */
@Injectable()
export class ExperienceDetailStore implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);

  readonly experience = this.experienceService.getById(this.route.snapshot.paramMap.get('id')!);
  readonly days = computed(() => (this.experience ? experienceDays(this.experience) : []));

  constructor() {
    if (this.experience) {
      // Subscribe before fetching, not after: a message inserted between the
      // select executing on the server and the channel finishing its join
      // would otherwise be in neither the snapshot nor the stream, and simply
      // never appear. loadChatMessages merges rather than overwrites, so an
      // insert delivered while the fetch is still in flight survives too.
      this.subscribeToChatMessages();
      this.loadChatMessages();
      this.loadPhotos();
      this.loadItinerary();
      this.loadIdeas();
    }
  }

  ngOnDestroy(): void {
    this.chatChannel?.unsubscribe();
  }

  isMe(member: { id: string }): boolean {
    return member.id === this.authService.userId();
  }

  // Delete experience (creator-only)
  readonly isCreator = computed(() => !!this.experience && this.experience.createdBy === this.authService.userId());
  readonly confirmingExperienceDelete = signal(false);
  readonly deletingExperience = signal(false);
  readonly deleteExperienceError = signal<string | null>(null);

  async deleteExperience(): Promise<void> {
    if (!this.experience || !this.isCreator()) {
      return;
    }

    this.deletingExperience.set(true);
    this.deleteExperienceError.set(null);

    try {
      await this.experienceService.deleteExperience(this.experience.id);
      this.router.navigate(['/dashboard']);
    } catch {
      this.deleteExperienceError.set('Failed to delete experience. Please try again.');
      this.deletingExperience.set(false);
    }
  }

  // Invite people
  readonly invitingOpen = signal(false);
  readonly inviteLink = signal<string | null>(null);
  readonly inviteLoading = signal(false);
  readonly inviteError = signal<string | null>(null);
  readonly inviteCopied = signal(false);

  async openInviteModal(): Promise<void> {
    this.invitingOpen.set(true);
    this.inviteCopied.set(false);
    if (this.inviteLink() || !this.experience) {
      return;
    }

    this.inviteLoading.set(true);
    this.inviteError.set(null);
    try {
      this.inviteLink.set(await this.experienceService.getOrCreateInviteLink(this.experience.id));
    } catch {
      this.inviteError.set('Could not create an invite link. Please try again.');
    } finally {
      this.inviteLoading.set(false);
    }
  }

  closeInviteModal(): void {
    this.invitingOpen.set(false);
  }

  async copyInviteLink(): Promise<void> {
    const link = this.inviteLink();
    if (!link) {
      return;
    }
    await navigator.clipboard.writeText(link);
    this.inviteCopied.set(true);
  }

  readonly revokingInvite = signal(false);

  /** Invalidates the current link so a leaked one stops working. A new link is minted on next open. */
  async revokeInviteLink(): Promise<void> {
    if (!this.experience || this.revokingInvite()) {
      return;
    }

    this.revokingInvite.set(true);
    this.inviteError.set(null);
    try {
      await this.experienceService.revokeInviteLinks(this.experience.id);
      this.inviteLink.set(null);
      this.inviteCopied.set(false);
    } catch {
      this.inviteError.set('Could not revoke the link. Please try again.');
    } finally {
      this.revokingInvite.set(false);
    }
  }

  // Photos (timeline)
  readonly photos = signal<TimelinePhoto[]>([]);
  readonly photosLoading = signal(false);
  readonly uploadingPhotos = signal(false);
  readonly photoError = signal<string | null>(null);
  /**
   * Set when the fetch itself failed, so the timeline can say "couldn't load"
   * instead of rendering its "No photos yet" empty state — which tells the user
   * their photos don't exist when the truth is we never managed to ask.
   */
  readonly photosLoadFailed = signal(false);

  private async loadPhotos(): Promise<void> {
    if (!this.experience) {
      return;
    }

    this.photosLoading.set(true);
    this.photosLoadFailed.set(false);

    const { data, error } = await this.supabase.client
      .from('media')
      .select('id, storage_path, caption, uploaded_by')
      .eq('experience_id', this.experience.id)
      .eq('media_type', 'photo')
      .order('created_at', { ascending: false });

    if (error || !data) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    if (data.length === 0) {
      this.photos.set([]);
      this.photosLoading.set(false);
      return;
    }

    const { data: signedUrls, error: signError } = await this.supabase.client.storage
      .from('media')
      .createSignedUrls(
        data.map((row) => row.storage_path),
        SIGNED_URL_TTL_SECONDS,
      );

    if (signError || !signedUrls) {
      this.photos.set([]);
      this.photosLoadFailed.set(true);
      this.photosLoading.set(false);
      return;
    }

    this.photos.set(
      data
        .map((row, i) => ({
          id: row.id,
          url: signedUrls[i]?.signedUrl ?? '',
          caption: row.caption,
          storagePath: row.storage_path,
          uploadedBy: row.uploaded_by,
        }))
        .filter((photo): photo is TimelinePhoto => !!photo.url),
    );
    this.photosLoading.set(false);
  }

  async uploadPhotos(files: File[]): Promise<void> {
    const userId = this.authService.userId();
    if (!this.experience || !userId || files.length === 0) {
      return;
    }

    this.uploadingPhotos.set(true);
    this.photoError.set(null);
    let skipped = false;

    try {
      for (const file of files) {
        if (!file.type.startsWith('image/') || file.size > MAX_PHOTO_BYTES) {
          skipped = true;
          continue;
        }

        const ext = file.name.includes('.') ? file.name.split('.').pop() : 'jpg';
        const path = `${this.experience.id}/${crypto.randomUUID()}.${ext}`;

        const { error: uploadError } = await this.supabase.client.storage
          .from('media')
          .upload(path, file, { contentType: file.type });

        if (uploadError) {
          throw uploadError;
        }

        const { error: insertError } = await this.supabase.client.from('media').insert({
          experience_id: this.experience.id,
          uploaded_by: userId,
          storage_path: path,
          media_type: 'photo',
        });

        if (insertError) {
          throw insertError;
        }
      }

      if (skipped) {
        this.photoError.set('Some files were skipped (not an image, or over 15MB).');
      }

      await this.loadPhotos();
    } catch {
      this.photoError.set("Couldn't upload one or more photos. Try again.");
    } finally {
      this.uploadingPhotos.set(false);
    }
  }

  // Falls back to a member built from the real auth user id (never a
  // different member) if the local members list hasn't caught up yet —
  // `?? this.experience!.members[0]` used to substitute an arbitrary other
  // member here, which silently made someone else the owner/attendee of
  // whatever the current user created.
  private me() {
    const userId = this.authService.userId();
    return (
      this.experience?.members.find((m) => m.id === userId) ?? {
        id: userId ?? '',
        initials: '?',
        color: 'bg-gray-400',
      }
    );
  }

  // Chat
  readonly messages = signal<ChatMessage[]>([]);
  readonly chatError = signal<string | null>(null);
  private chatChannel: RealtimeChannel | null = null;

  private resolveAuthor(authorId: string): ExperienceMember {
    return (
      this.experience?.members.find((m) => m.id === authorId) ?? {
        id: authorId,
        initials: '?',
        color: 'bg-gray-400',
      }
    );
  }

  /** Null author_id means a system message (e.g. "new event added"), not attached to any user. */
  private resolveAuthorOrNull(authorId: string | null): ExperienceMember | null {
    return authorId ? this.resolveAuthor(authorId) : null;
  }

  private async loadChatMessages(): Promise<void> {
    if (!this.experience) {
      return;
    }

    const { data, error } = await this.supabase.client
      .from('chat_messages')
      .select('id, body, author_id, created_at, itinerary_item_id, itinerary_item_deleted_by, itinerary_item_deleted_at')
      .eq('experience_id', this.experience.id)
      .order('created_at', { ascending: true });

    if (error || !data) {
      this.chatError.set("Couldn't load the conversation. Reload to try again.");
      return;
    }

    this.chatError.set(null);

    const fetched: ChatMessage[] = data.map((row) => ({
      id: row.id,
      author: this.resolveAuthorOrNull(row.author_id),
      text: row.body,
      createdAt: new Date(row.created_at),
      itineraryItemId: row.itinerary_item_id,
      itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
      itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
    }));

    // Merge, don't overwrite: anything the realtime channel delivered while
    // this fetch was in flight is newer than the snapshot and would be thrown
    // away by a plain .set(). Fetched rows win on id collision since they carry
    // resolved deletion metadata the realtime payload may predate.
    this.messages.update((existing) => {
      const byId = new Map(existing.map((message) => [message.id, message]));
      for (const message of fetched) {
        byId.set(message.id, message);
      }
      return [...byId.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    });
  }

  private subscribeToChatMessages(): void {
    if (!this.experience) {
      return;
    }

    type ChatMessageRow = {
      id: string;
      body: string;
      author_id: string | null;
      created_at: string;
      itinerary_item_id: string | null;
      itinerary_item_deleted_by: string | null;
      itinerary_item_deleted_at: string | null;
    };

    this.chatChannel = this.supabase.client
      .channel(`chat:${this.experience.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `experience_id=eq.${this.experience.id}`,
        },
        (payload) => {
          const row = payload.new as ChatMessageRow;
          this.messages.update((messages) =>
            messages.some((m) => m.id === row.id)
              ? messages
              : [
                  ...messages,
                  {
                    id: row.id,
                    author: this.resolveAuthorOrNull(row.author_id),
                    text: row.body,
                    createdAt: new Date(row.created_at),
                    itineraryItemId: row.itinerary_item_id,
                    itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
                    itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
                  },
                ],
          );
        },
      )
      .on(
        // Fires when notify_chat_of_new_itinerary_item's tombstone trigger marks
        // a message's referenced event as deleted, so an already-open chat tab
        // (this tab or another member's) reflects it without a reload.
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'chat_messages',
          filter: `experience_id=eq.${this.experience.id}`,
        },
        (payload) => {
          const row = payload.new as ChatMessageRow;
          this.messages.update((messages) =>
            messages.map((m) =>
              m.id === row.id
                ? {
                    ...m,
                    itineraryItemDeletedBy: this.resolveAuthorOrNull(row.itinerary_item_deleted_by),
                    itineraryItemDeletedAt: row.itinerary_item_deleted_at ? new Date(row.itinerary_item_deleted_at) : null,
                  }
                : m,
            ),
          );
        },
      )
      .subscribe();
  }

  async sendMessage(text: string): Promise<boolean> {
    const trimmed = text.trim();
    const userId = this.authService.userId();
    if (!trimmed || !this.experience || !userId) {
      return false;
    }

    this.chatError.set(null);
    const { error } = await this.supabase.client
      .from('chat_messages')
      .insert({ experience_id: this.experience.id, author_id: userId, body: trimmed });

    if (error) {
      this.chatError.set("Couldn't send your message. Try again.");
      return false;
    }

    return true;
  }

  // Itinerary
  readonly itinerary = signal<ItineraryItem[]>([]);
  readonly itineraryLoading = signal(false);
  readonly itineraryError = signal<string | null>(null);
  readonly creatingItem = signal(false);

  private toItineraryItem(row: ItineraryItemRow): ItineraryItem {
    return {
      id: row.id,
      date: row.item_date,
      // Postgres `time` comes back as "HH:MM:SS" — slice to "HH:MM" to
      // match every helper below (timeToMinutes, formatTime, the
      // itineraryDays sort) which all assume that shape.
      startTime: row.start_time.slice(0, 5),
      endTime: row.end_time.slice(0, 5),
      title: row.title,
      owner: this.resolveAuthor(row.created_by),
      private: row.is_private,
      sourceIdeaId: row.source_idea_id,
      attendees: row.itinerary_item_attendees.map((a) => ({
        id: a.id,
        member: this.resolveAuthor(a.user_id),
        status: a.status,
      })),
    };
  }

  private async loadItinerary(): Promise<void> {
    if (!this.experience) {
      return;
    }

    this.itineraryLoading.set(true);
    const { data, error } = await this.supabase.client
      .from('itinerary_items')
      .select(ITINERARY_ITEM_SELECT)
      .eq('experience_id', this.experience.id)
      .order('item_date', { ascending: true })
      .order('start_time', { ascending: true });

    this.itineraryLoading.set(false);

    if (error || !data) {
      this.itineraryError.set("Couldn't load the itinerary. Try again.");
      return;
    }

    this.itinerary.set((data as unknown as ItineraryItemRow[]).map((row) => this.toItineraryItem(row)));
  }

  private async fetchItineraryItem(id: string): Promise<ItineraryItem | null> {
    const { data, error } = await this.supabase.client
      .from('itinerary_items')
      .select(ITINERARY_ITEM_SELECT)
      .eq('id', id)
      .single();

    if (error || !data) {
      return null;
    }

    return this.toItineraryItem(data as unknown as ItineraryItemRow);
  }

  readonly itineraryDays = computed<ItineraryDay[]>(() => {
    if (!this.experience) {
      return [];
    }

    const visible = this.itinerary().filter((item) => !item.private || this.isMe(item.owner));

    return experienceDays(this.experience).map((date) => ({
      date,
      items: visible.filter((item) => item.date === date).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    }));
  });

  readonly notifications = signal<{ id: string; text: string }[]>([]);

  dismissNotification(id: string) {
    this.notifications.update((list) => list.filter((n) => n.id !== id));
  }

  // Itinerary item modal
  readonly selectedItemId = signal<string | null>(null);
  readonly confirmingDelete = signal(false);

  readonly selectedItem = computed(
    () => this.itinerary().find((item) => item.id === this.selectedItemId()) ?? null,
  );

  openItem(item: ItineraryItem) {
    this.selectItineraryItem(item.id);
  }

  selectItineraryItem(itemId: string) {
    this.selectedItemId.set(itemId);
    this.confirmingDelete.set(false);
    this.invitingToItemId.set(null);
  }

  closeItemModal() {
    this.selectedItemId.set(null);
    this.confirmingDelete.set(false);
    this.invitingToItemId.set(null);
  }

  hasJoined(item: ItineraryItem): boolean {
    const myId = this.authService.userId();
    return !!myId && item.attendees.some((a) => a.member.id === myId && a.status === 'accepted');
  }

  attendingMembers(item: ItineraryItem): ExperienceMember[] {
    return item.attendees.filter((a) => a.status === 'accepted').map((a) => a.member);
  }

  pendingAttendees(item: ItineraryItem): ExperienceMember[] {
    return item.attendees.filter((a) => a.status === 'pending').map((a) => a.member);
  }

  inviteCandidates(item: ItineraryItem): ExperienceMember[] {
    const existingIds = new Set(item.attendees.map((a) => a.member.id));
    return (this.experience?.members ?? []).filter((m) => !existingIds.has(m.id));
  }

  myPendingAttendee(item: ItineraryItem): ItineraryAttendee | null {
    const myId = this.authService.userId();
    return item.attendees.find((a) => a.member.id === myId && a.status === 'pending') ?? null;
  }

  readonly myPendingInvites = computed(() => this.itinerary().filter((item) => this.myPendingAttendee(item) !== null));

  joinSelectedItem() {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    const conflicts = this.findConflicts(item.date, item.startTime, item.endTime);
    if (conflicts.length > 0) {
      this.pendingConflict.set({ kind: 'join', itemId: item.id, conflicts });
      return;
    }

    void this.addAttendee(item.id);
  }

  private async addAttendee(itemId: string): Promise<void> {
    const userId = this.authService.userId();
    if (!userId) {
      return;
    }

    const { data: inserted, error } = await this.supabase.client
      .from('itinerary_item_attendees')
      .insert({ itinerary_item_id: itemId, user_id: userId, status: 'accepted', invited_by: userId })
      .select('id')
      .single();

    if (error || !inserted) {
      this.itineraryError.set("Couldn't join that event. Try again.");
      return;
    }

    this.itineraryError.set(null);
    this.itinerary.update((items) =>
      items.map((i) =>
        i.id === itemId
          ? { ...i, attendees: [...i.attendees, { id: inserted.id, member: this.me(), status: 'accepted' as const }] }
          : i,
      ),
    );
  }

  async leaveSelectedItem(): Promise<void> {
    const item = this.selectedItem();
    const myId = this.authService.userId();
    if (!item || !myId) {
      return;
    }

    const attendee = item.attendees.find((a) => a.member.id === myId);
    if (!attendee) {
      return;
    }

    await this.deleteAttendeeRow(item.id, attendee.id);
  }

  /** Shared delete-by-id used by leave / decline / conflict-resolution. */
  private async deleteAttendeeRow(itemId: string, attendeeId: string): Promise<void> {
    const { error } = await this.supabase.client.from('itinerary_item_attendees').delete().eq('id', attendeeId);
    if (error) {
      // Without this the button appears to do nothing and the list still shows
      // you attending, until a reload contradicts what you just saw.
      this.itineraryError.set("Couldn't update that event. Try again.");
      return;
    }

    this.itineraryError.set(null);
    this.itinerary.update((items) =>
      items.map((i) => (i.id === itemId ? { ...i, attendees: i.attendees.filter((a) => a.id !== attendeeId) } : i)),
    );
  }

  async deleteSelectedItem(): Promise<void> {
    const item = this.selectedItem();
    if (!item) {
      return;
    }

    await this.removeItineraryItem(item);
    this.closeItemModal();
  }

  /** Deletes an itinerary item outright (cascades its attendee rows) and notifies any other attendees it had. */
  private async removeItineraryItem(item: ItineraryItem): Promise<void> {
    const otherNames = item.attendees
      .filter((a) => a.member.id !== item.owner.id)
      .map((a) => a.member.initials);

    const { error } = await this.supabase.client.from('itinerary_items').delete().eq('id', item.id);
    if (error) {
      this.itineraryError.set("Couldn't delete that event. Try again.");
      return;
    }

    this.itinerary.update((items) => items.filter((i) => i.id !== item.id));

    if (otherNames.length > 0) {
      const names = otherNames.join(', ');
      const verb = otherNames.length === 1 ? 'was' : 'were';
      this.notifications.update((list) => [
        ...list,
        { id: `notif-${Date.now()}`, text: `"${item.title}" was removed from the calendar — ${names} ${verb} notified.` },
      ]);
    }
  }

  addItem(
    date: string,
    startTime: string,
    endTime: string | null,
    title: string,
    isPrivate: boolean,
    inviteeIds: string[] = [],
  ) {
    this.tryCreateItineraryItem(date, startTime, endTime, title, isPrivate, inviteeIds);
  }

  // Invites
  readonly respondingAttendeeIds = signal<Set<string>>(new Set());
  readonly invitingToItemId = signal<string | null>(null);
  readonly selectedInviteCandidateIds = signal<Set<string>>(new Set());
  readonly invitingMembers = signal(false);
  readonly inviteMembersError = signal<string | null>(null);

  isResponding(attendeeId: string): boolean {
    return this.respondingAttendeeIds().has(attendeeId);
  }

  async respondToInvite(item: ItineraryItem, attendeeId: string, accept: boolean): Promise<void> {
    if (this.isResponding(attendeeId)) {
      return;
    }

    if (!accept) {
      this.respondingAttendeeIds.update((ids) => new Set(ids).add(attendeeId));
      await this.deleteAttendeeRow(item.id, attendeeId);
      this.respondingAttendeeIds.update((ids) => {
        const next = new Set(ids);
        next.delete(attendeeId);
        return next;
      });
      return;
    }

    const conflicts = this.findConflicts(item.date, item.startTime, item.endTime);
    if (conflicts.length > 0) {
      this.pendingConflict.set({ kind: 'acceptInvite', itemId: item.id, attendeeId, conflicts });
      return;
    }

    this.respondingAttendeeIds.update((ids) => new Set(ids).add(attendeeId));
    await this.finalizeAcceptInvite(item.id, attendeeId);
    this.respondingAttendeeIds.update((ids) => {
      const next = new Set(ids);
      next.delete(attendeeId);
      return next;
    });
  }

  private async finalizeAcceptInvite(itemId: string, attendeeId: string): Promise<void> {
    const { error } = await this.supabase.client
      .from('itinerary_item_attendees')
      .update({ status: 'accepted' })
      .eq('id', attendeeId);

    if (error) {
      this.itineraryError.set("Couldn't accept that invite. Try again.");
      return;
    }

    this.itineraryError.set(null);
    this.itinerary.update((items) =>
      items.map((i) =>
        i.id === itemId
          ? { ...i, attendees: i.attendees.map((a) => (a.id === attendeeId ? { ...a, status: 'accepted' as const } : a)) }
          : i,
      ),
    );
  }

  openInviteMembersPicker(itemId: string): void {
    this.invitingToItemId.set(itemId);
    this.selectedInviteCandidateIds.set(new Set());
    this.inviteMembersError.set(null);
  }

  closeInviteMembersPicker(): void {
    this.invitingToItemId.set(null);
  }

  toggleInviteCandidate(memberId: string): void {
    this.selectedInviteCandidateIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(memberId)) {
        next.delete(memberId);
      } else {
        next.add(memberId);
      }
      return next;
    });
  }

  async sendSelectedInvites(): Promise<void> {
    const itemId = this.invitingToItemId();
    const memberIds = Array.from(this.selectedInviteCandidateIds());
    if (!itemId || memberIds.length === 0) {
      return;
    }

    await this.inviteMembers(itemId, memberIds);
    if (!this.inviteMembersError()) {
      this.closeInviteMembersPicker();
    }
  }

  private async inviteMembers(itemId: string, memberIds: string[]): Promise<void> {
    const myId = this.authService.userId();
    if (!myId) {
      return;
    }

    this.invitingMembers.set(true);
    this.inviteMembersError.set(null);

    const { data: inserted, error } = await this.supabase.client
      .from('itinerary_item_attendees')
      .insert(
        memberIds.map((memberId) => ({
          itinerary_item_id: itemId,
          user_id: memberId,
          status: 'pending',
          invited_by: myId,
        })),
      )
      .select('id, user_id');

    this.invitingMembers.set(false);

    if (error || !inserted) {
      this.inviteMembersError.set("Couldn't send invites. Try again.");
      return;
    }

    this.itinerary.update((items) =>
      items.map((i) =>
        i.id === itemId
          ? {
              ...i,
              attendees: [
                ...i.attendees,
                ...inserted.map((row) => ({
                  id: row.id,
                  member: this.resolveAuthor(row.user_id),
                  status: 'pending' as const,
                })),
              ],
            }
          : i,
      ),
    );
  }

  // Scheduling conflicts
  readonly pendingConflict = signal<PendingConflict | null>(null);

  readonly pendingTarget = computed(() => {
    const pending = this.pendingConflict();
    if (!pending) {
      return null;
    }
    if (pending.kind === 'create') {
      return { title: pending.title, date: pending.date, startTime: pending.startTime, endTime: pending.endTime };
    }
    const item = this.itinerary().find((i) => i.id === pending.itemId);
    return item ? { title: item.title, date: item.date, startTime: item.startTime, endTime: item.endTime } : null;
  });

  private findConflicts(date: string, startTime: string, endTime: string): ItineraryItem[] {
    const start = timeToMinutes(startTime);
    const end = timeToMinutes(endTime);
    const myId = this.authService.userId();

    return this.itinerary().filter((item) => {
      const amAttending = item.attendees.some((a) => a.member.id === myId && a.status === 'accepted');
      if (item.date !== date || !myId || !amAttending) {
        return false;
      }
      const itemStart = timeToMinutes(item.startTime);
      const itemEnd = timeToMinutes(item.endTime);
      return start < itemEnd && itemStart < end;
    });
  }

  private tryCreateItineraryItem(
    date: string,
    startTime: string,
    endTime: string | null,
    title: string,
    isPrivate: boolean,
    inviteeIds: string[] = [],
    sourceIdeaId?: string,
  ) {
    const resolvedEndTime =
      endTime && timeToMinutes(endTime) > timeToMinutes(startTime)
        ? endTime
        : defaultEndTime(startTime, DEFAULT_DURATION_MINUTES);

    const conflicts = this.findConflicts(date, startTime, resolvedEndTime);

    if (conflicts.length === 0) {
      void this.finalizeCreateItineraryItem(date, startTime, resolvedEndTime, title, isPrivate, inviteeIds, sourceIdeaId);
      return;
    }

    this.pendingConflict.set({
      kind: 'create',
      date,
      startTime,
      endTime: resolvedEndTime,
      title,
      private: isPrivate,
      inviteeIds,
      sourceIdeaId,
      conflicts,
    });
  }

  private async finalizeCreateItineraryItem(
    date: string,
    startTime: string,
    endTime: string,
    title: string,
    isPrivate: boolean,
    inviteeIds: string[],
    sourceIdeaId?: string,
  ): Promise<void> {
    this.creatingItem.set(true);
    await this.createItineraryItem(date, startTime, endTime, title, isPrivate, inviteeIds, sourceIdeaId ?? null);
    this.creatingItem.set(false);
  }

  cancelPendingConflict() {
    this.pendingConflict.set(null);
  }

  async resolvePendingConflictByRemovingConflicts(): Promise<void> {
    const pending = this.pendingConflict();
    const myId = this.authService.userId();
    if (!pending || !myId) {
      return;
    }

    for (const conflict of pending.conflicts) {
      if (conflict.owner.id === myId) {
        // I own this conflicting item — "leaving" it wouldn't actually hide
        // it (itineraryDays always shows an item to its owner regardless of
        // attendance), so the only way to genuinely remove it is deleting
        // it outright, same as the item-detail modal's delete action.
        await this.removeItineraryItem(conflict);
      } else {
        const attendee = conflict.attendees.find((a) => a.member.id === myId);
        if (attendee) {
          await this.deleteAttendeeRow(conflict.id, attendee.id);
        }
      }
    }

    if (pending.kind === 'create') {
      await this.finalizeCreateItineraryItem(
        pending.date,
        pending.startTime,
        pending.endTime,
        pending.title,
        pending.private,
        pending.inviteeIds,
        pending.sourceIdeaId,
      );
    } else if (pending.kind === 'join') {
      await this.addAttendee(pending.itemId);
    } else {
      await this.finalizeAcceptInvite(pending.itemId, pending.attendeeId);
    }

    this.pendingConflict.set(null);
  }

  private async createItineraryItem(
    date: string,
    startTime: string,
    endTime: string,
    title: string,
    isPrivate: boolean,
    inviteeIds: string[],
    sourceIdeaId: string | null = null,
  ): Promise<ItineraryItem | null> {
    const userId = this.authService.userId();
    if (!this.experience || !userId) {
      return null;
    }

    const { data: inserted, error: insertError } = await this.supabase.client
      .from('itinerary_items')
      .insert({
        experience_id: this.experience.id,
        created_by: userId,
        title,
        item_date: date,
        start_time: startTime,
        end_time: endTime,
        is_private: isPrivate,
        source_idea_id: sourceIdeaId,
      })
      .select('id')
      .single();

    if (insertError || !inserted) {
      this.itineraryError.set("Couldn't create that event. Try again.");
      return null;
    }

    if (!isPrivate && inviteeIds.length > 0) {
      const { error: inviteError } = await this.supabase.client.from('itinerary_item_attendees').insert(
        inviteeIds.map((inviteeId) => ({
          itinerary_item_id: inserted.id,
          user_id: inviteeId,
          status: 'pending',
          invited_by: userId,
        })),
      );

      if (inviteError) {
        this.itineraryError.set('Event created, but some invites failed to send.');
      }
    }

    // Re-fetch rather than trusting the insert's own RETURNING: the
    // on_itinerary_item_created trigger that auto-accepts the creator as
    // an attendee runs after RETURNING is evaluated (same reasoning as
    // ExperienceService.addExperience()), so the row from the insert
    // itself wouldn't yet include that attendee.
    const item = await this.fetchItineraryItem(inserted.id);
    if (item) {
      this.itinerary.update((items) => [...items, item]);
    }
    return item;
  }

  // Ideas
  readonly ideas = signal<Idea[]>([]);
  readonly ideasLoading = signal(false);
  readonly ideasError = signal<string | null>(null);
  readonly addingIdea = signal(false);
  readonly votingIdeaIds = signal<Set<string>>(new Set());
  readonly deletingIdeaIds = signal<Set<string>>(new Set());
  readonly deleteIdeaError = signal<string | null>(null);

  readonly sortedIdeas = computed(() => [...this.ideas()].sort((a, b) => b.votes.length - a.votes.length));

  private async loadIdeas(): Promise<void> {
    if (!this.experience) {
      return;
    }

    this.ideasLoading.set(true);
    const { data, error } = await this.supabase.client
      .from('ideas')
      .select('id, body, suggested_by, idea_votes ( user_id )')
      .eq('experience_id', this.experience.id)
      .order('created_at', { ascending: true });

    this.ideasLoading.set(false);

    if (error || !data) {
      this.ideasError.set("Couldn't load ideas. Try again.");
      return;
    }

    this.ideas.set(
      (data as unknown as IdeaRow[]).map((row) => ({
        id: row.id,
        text: row.body,
        suggestedBy: this.resolveAuthor(row.suggested_by),
        votes: row.idea_votes.map((v) => v.user_id),
      })),
    );
  }

  hasVoted(idea: Idea): boolean {
    const myId = this.authService.userId();
    return !!myId && idea.votes.includes(myId);
  }

  isVoting(ideaId: string): boolean {
    return this.votingIdeaIds().has(ideaId);
  }

  async toggleVote(idea: Idea): Promise<void> {
    const myId = this.authService.userId();
    if (!myId || this.isVoting(idea.id)) {
      return;
    }

    this.votingIdeaIds.update((ids) => new Set(ids).add(idea.id));
    const alreadyVoted = this.hasVoted(idea);

    const { error } = alreadyVoted
      ? await this.supabase.client.from('idea_votes').delete().eq('idea_id', idea.id).eq('user_id', myId)
      : await this.supabase.client.from('idea_votes').insert({ idea_id: idea.id, user_id: myId });

    if (error) {
      this.ideasError.set("Couldn't save your vote. Try again.");
    } else {
      this.ideasError.set(null);
      this.ideas.update((ideas) =>
        ideas.map((i) =>
          i.id === idea.id
            ? { ...i, votes: alreadyVoted ? i.votes.filter((v) => v !== myId) : [...i.votes, myId] }
            : i,
        ),
      );
    }

    this.votingIdeaIds.update((ids) => {
      const next = new Set(ids);
      next.delete(idea.id);
      return next;
    });
  }

  /** Derived from the real itinerary data's source_idea_id, rather than a local map, so it survives a reload. */
  itineraryItemIdForIdea(ideaId: string): string | null {
    return this.itinerary().find((item) => item.sourceIdeaId === ideaId)?.id ?? null;
  }

  addIdeaToItinerary(idea: Idea, date: string, startTime: string, endTime: string | null, isPrivate: boolean) {
    this.tryCreateItineraryItem(date, startTime, endTime, idea.text, isPrivate, [], idea.id);
  }

  async addIdea(text: string): Promise<void> {
    const trimmed = text.trim();
    const userId = this.authService.userId();
    if (!trimmed || !this.experience || !userId) {
      return;
    }

    this.addingIdea.set(true);
    this.ideasError.set(null);

    const { data: inserted, error } = await this.supabase.client
      .from('ideas')
      .insert({ experience_id: this.experience.id, suggested_by: userId, body: trimmed })
      .select('id')
      .single();

    this.addingIdea.set(false);

    if (error || !inserted) {
      this.ideasError.set("Couldn't add that idea. Try again.");
      return;
    }

    this.ideas.update((ideas) => [...ideas, { id: inserted.id, text: trimmed, suggestedBy: this.me(), votes: [] }]);
  }

  isDeletingIdea(ideaId: string): boolean {
    return this.deletingIdeaIds().has(ideaId);
  }

  async deleteIdea(ideaId: string): Promise<void> {
    if (this.isDeletingIdea(ideaId)) {
      return;
    }

    this.deletingIdeaIds.update((ids) => new Set(ids).add(ideaId));
    this.deleteIdeaError.set(null);

    const { error } = await this.supabase.client.from('ideas').delete().eq('id', ideaId);

    if (error) {
      this.deleteIdeaError.set("Couldn't delete that idea. Try again.");
    } else {
      this.ideas.update((ideas) => ideas.filter((i) => i.id !== ideaId));
    }

    this.deletingIdeaIds.update((ids) => {
      const next = new Set(ids);
      next.delete(ideaId);
      return next;
    });
  }
}
