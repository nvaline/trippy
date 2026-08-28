import { Injectable, computed, inject, signal } from '@angular/core';
import { toAttendeeStatus } from '../../core/db-enums';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { ExperienceMember, ItineraryAttendee, ItineraryItem, defaultEndTime, timeToMinutes } from '../../dashboard/experience';
import { RefreshGate } from '../shared/refresh-gate';
import { describeWriteError, isStaleStateError, isUniqueViolationOn } from '../../core/supabase-error';

/**
 * The partial unique index added by `20260825010522_f289_one_itinerary_item_per_idea`.
 * Named here because the message below is only correct for THIS constraint.
 */
const ONE_ITEM_PER_IDEA_INDEX = 'itinerary_items_one_per_idea';

export interface ItineraryDay {
  date: string;
  items: ItineraryItem[];
}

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
  | { kind: 'acceptInvite'; itemId: string; attendeeId: string; conflicts: ItineraryItem[] }
  | {
      kind: 'edit';
      itemId: string;
      date: string;
      startTime: string;
      endTime: string;
      title: string;
      conflicts: ItineraryItem[];
    };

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
  // status is `text` + a check constraint in Postgres, so it arrives as a bare
  // string; toAttendeeStatus narrows it. This interface describes the row as
  // the database returns it, not as the app wants it.
  itinerary_item_attendees: { id: string; user_id: string; status: string }[];
}

const ITINERARY_ITEM_SELECT =
  'id, title, item_date, start_time, end_time, is_private, created_by, source_idea_id, itinerary_item_attendees ( id, user_id, status )';

/**
 * The experience's day-by-day plan: items, who's attending, per-item invites,
 * scheduling-conflict resolution, and the state of the item detail modal.
 *
 * Much the largest of the page's stores, and deliberately still one unit — the
 * conflict detection spans items *and* attendee status, and the item modal
 * drives joining, leaving, deleting and inviting, so splitting further would
 * mean inventing a mediator between the halves rather than cutting a real seam.
 *
 * Provided at ExperienceDetailComponent level: the item detail, conflict and
 * invite-picker modals all render in that shell's own template rather than in
 * the itinerary tab, so tab-level scoping would put them out of reach.
 */
@Injectable()
export class ItineraryStore {
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly context = inject(ExperienceContext);

  private readonly refreshGate = new RefreshGate(() => void this.loadItinerary());

  /**
   * The loud/quiet contract (the expenses store's, applied here the same day):
   * the loading flag means "fetching with nothing trustworthy to show", not
   * "fetching" — a re-read keeps the rows already on screen and swaps them in
   * one pass. Loud only for the first-ever load, or after a failed one.
   */
  private everLoaded = false;
  /** Load-path failures only — itineraryError doubles as the WRITE error signal. */
  private lastLoadFailed = false;

  constructor() {
    if (this.context.experience) {
      this.loadItinerary();
      this.refreshGate.markLoaded();
    }
  }

  /** Re-read on tab entry / regained visibility — see RefreshGate (F-113). */
  refresh(): void {
    this.refreshGate.run();
  }

  // Itinerary
  readonly itinerary = signal<ItineraryItem[]>([]);
  readonly itineraryLoading = signal(false);
  readonly itineraryError = signal<string | null>(null);

  /**
   * Bumped by every write to `itineraryError` that is NOT the loader clearing up
   * after itself (F-326, applied here as F-327 — TimelinePhotoStore is the
   * reference implementation and carries the full reasoning).
   *
   * The loader reads it before its first await and clears only if it has not
   * moved: a load may retire an error that PREDATES it, never one raised
   * while it was in flight. A counter rather than a boolean because loads
   * overlap.
   */
  private errorGeneration = 0;

  /** Every non-loader-clear write. See `errorGeneration`. */
  private setItineraryError(message: string | null): void {
    this.errorGeneration++;
    this.itineraryError.set(message);
  }
  readonly creatingItem = signal(false);

  // Ids only, no resolution (F-294): a member resolved here was frozen into
  // the row while the roster could still be mid-refresh. Templates and the
  // member-returning helpers below resolve through the context, which
  // re-evaluates when the roster lands.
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
      ownerId: row.created_by,
      private: row.is_private,
      sourceIdeaId: row.source_idea_id,
      attendees: row.itinerary_item_attendees.map((a) => ({
        id: a.id,
        memberId: a.user_id,
        status: toAttendeeStatus(a.status),
      })),
    };
  }

  private async loadItinerary(): Promise<void> {
    if (!this.context.experience) {
      return;
    }
    // Read BEFORE any await, so it names the state this load set out from.
    const generationAtStart = this.errorGeneration;

    if (!this.everLoaded || this.lastLoadFailed) {
      this.itineraryLoading.set(true);
    }
    const { data, error } = await this.supabase.client
      .from('itinerary_items')
      .select(ITINERARY_ITEM_SELECT)
      .eq('experience_id', this.context.experience.id)
      .order('item_date', { ascending: true })
      .order('start_time', { ascending: true });

    this.itineraryLoading.set(false);
    this.everLoaded = true;

    if (error || !data) {
      this.lastLoadFailed = true;
      this.setItineraryError("Couldn't load the itinerary. Try again.");
      return;
    }
    this.lastLoadFailed = false;

    // Cleared on a successful read, so a failure message cannot outlive the
    // condition it described. Write handlers set theirs AFTER awaiting this,
    // for exactly that reason (F-287).
    //
    // But ONLY if nothing set one while this load was in flight (F-326,
    // applied here as F-327). "Write handlers set theirs after awaiting this"
    // holds when the write controls the ordering — and does not when a load
    // that started EARLIER lands LATER. The constructor fires this load
    // un-awaited, so on a slow first read a refusal raised by a write in that
    // window was wiped: no message, nothing done, no way to tell why.
    if (this.errorGeneration === generationAtStart) {
      this.itineraryError.set(null);
    }
    this.itinerary.set(data.map((row) => this.toItineraryItem(row)));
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

    return this.toItineraryItem(data);
  }

  /**
   * Resolves one item for a non-modal card — chat's event card, which must
   * not silently pop the item-detail modal open behind the tab it lives on.
   * `selectItineraryItem()` (above) sets `selectedItemId` unconditionally as
   * its very first line, which *is* the modal's open state; this is the same
   * cache-then-fetch shape with that one line removed. Merges into
   * `itinerary()` exactly as `selectItineraryItem` does, so the itinerary
   * tab's own grid benefits from the same fetch (F-114's reasoning, reused).
   */
  async resolveItemForCard(itemId: string): Promise<ItineraryItem | null> {
    const cached = this.itinerary().find((item) => item.id === itemId);
    if (cached) {
      return cached;
    }

    const item = await this.fetchItineraryItem(itemId);
    if (item) {
      this.itinerary.update((items) => (items.some((existing) => existing.id === item.id) ? items : [...items, item]));
    }
    return item;
  }

  /**
   * Joins a specific item by id without opening the modal — the chat event
   * card's Join button. A conflict still routes through the existing
   * `pendingConflict` signal, so the shell's already-built conflict dialog
   * handles it exactly as it does for `joinSelectedItem()`; no new conflict
   * UI needed for the card.
   */
  async joinItemById(itemId: string): Promise<'joined' | 'conflict' | 'error'> {
    const item = await this.resolveItemForCard(itemId);
    if (!item) {
      return 'error';
    }

    const conflicts = this.findConflicts(item.date, item.startTime, item.endTime);
    if (conflicts.length > 0) {
      this.pendingConflict.set({ kind: 'join', itemId: item.id, conflicts });
      return 'conflict';
    }

    await this.addAttendee(item.id);
    return 'joined';
  }

  readonly itineraryDays = computed<ItineraryDay[]>(() => {
    if (!this.context.experience) {
      return [];
    }

    const visible = this.itinerary().filter((item) => !item.private || this.context.isMe({ id: item.ownerId }));

    return this.context.days().map((date) => ({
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

  /** A selected item is being fetched because it was not in the local list. */
  readonly loadingSelectedItem = signal(false);

  /** The selected item could not be found at all — it is not on the itinerary. */
  readonly selectedItemUnavailable = signal(false);

  openItem(item: ItineraryItem) {
    // Already in hand, so this cannot miss — the fetch path below early-returns.
    void this.selectItineraryItem(item.id);
  }

  /**
   * Opens an item's modal, fetching it first if this store has never seen it.
   *
   * `selectedItem` is a lookup into `itinerary()`, and chat is live while the
   * itinerary tab is not: the trigger announces "X added to the itinerary" over
   * realtime, the announcement arrives in an open chat, and the item is absent
   * from a list that last loaded before it existed. Clicking then set an id that
   * resolved to nothing — no modal, no message, no error (F-114). The
   * announcement is a promise the itinerary tab could not keep.
   *
   * Note the asymmetry it closes. The *deletion* path was already handled well:
   * the trigger tombstones the chat row, the UPDATE arrives live, and clicking
   * explains when and by whom. Only the create path failed, and it failed
   * silently.
   *
   * A targeted fetch rather than `refresh()`, which the fix sketch also offered:
   * `refresh()` is gated to one run per 2s (`RefreshGate`) and returns void, so
   * it can neither be awaited nor relied on to have run. This needs a definitive
   * answer about one id.
   */
  async selectItineraryItem(itemId: string): Promise<void> {
    this.selectedItemId.set(itemId);
    this.confirmingDelete.set(false);
    this.invitingToItemId.set(null);
    this.editingItemId.set(null);
    this.selectedItemUnavailable.set(false);

    if (this.itinerary().some((item) => item.id === itemId)) {
      return;
    }

    this.loadingSelectedItem.set(true);
    const item = await this.fetchItineraryItem(itemId);

    // The user may have closed the modal or opened a different item while this
    // was in flight; only the still-selected id may write the outcome.
    if (this.selectedItemId() !== itemId) {
      this.loadingSelectedItem.set(false);
      return;
    }
    this.loadingSelectedItem.set(false);

    if (!item) {
      // Genuinely not there — deleted between the announcement rendering and
      // the click, or never visible to this user. Say so rather than showing
      // nothing, which is the whole finding.
      this.selectedItemUnavailable.set(true);
      return;
    }

    // Merged rather than held aside, so the itinerary grid shows it too — which
    // is what "added to the itinerary" led the user to expect. Guarded against a
    // concurrent refresh having already added it.
    this.itinerary.update((items) =>
      items.some((existing) => existing.id === item.id) ? items : [...items, item],
    );
  }

  closeItemModal() {
    this.selectedItemId.set(null);
    this.confirmingDelete.set(false);
    this.invitingToItemId.set(null);
    this.editingItemId.set(null);
    this.selectedItemUnavailable.set(false);
    this.loadingSelectedItem.set(false);
  }

  // ---- calendar feed -------------------------------------------------------
  //
  // The subscribe sheet's server half. Both RPCs are member-gated definers;
  // the token they return is the ?token= credential the itinerary-feed Edge
  // Function trades for this user's attended events as ICS. Throwing the raw
  // error (not prose) is the F-287 discipline — the tab owns the wording.

  async feedToken(): Promise<string> {
    const experienceId = this.context.experience?.id;
    if (!experienceId) {
      throw new Error('No experience');
    }
    const { data, error } = await this.supabase.client.rpc('itinerary_feed_token', {
      p_experience_id: experienceId,
    });
    if (error || !data) {
      throw error ?? new Error('No token');
    }
    return data;
  }

  /** New token, old URL dead — rotation IS revocation. */
  async rotateFeedToken(): Promise<string> {
    const experienceId = this.context.experience?.id;
    if (!experienceId) {
      throw new Error('No experience');
    }
    const { data, error } = await this.supabase.client.rpc('rotate_itinerary_feed_token', {
      p_experience_id: experienceId,
    });
    if (error || !data) {
      throw error ?? new Error('No token');
    }
    return data;
  }

  hasJoined(item: ItineraryItem): boolean {
    const myId = this.authService.userId();
    return !!myId && item.attendees.some((a) => a.memberId === myId && a.status === 'accepted');
  }

  // The two member-returning helpers resolve THROUGH the context at call time
  // (F-294): they are called from templates, so a roster arriving after the
  // itinerary re-renders them with real names — the eager version froze "?".
  attendingMembers(item: ItineraryItem): ExperienceMember[] {
    return item.attendees.filter((a) => a.status === 'accepted').map((a) => this.context.resolveAuthor(a.memberId));
  }

  pendingAttendees(item: ItineraryItem): ExperienceMember[] {
    return item.attendees.filter((a) => a.status === 'pending').map((a) => this.context.resolveAuthor(a.memberId));
  }

  inviteCandidates(item: ItineraryItem): ExperienceMember[] {
    const existingIds = new Set(item.attendees.map((a) => a.memberId));
    return (this.context.experience?.members ?? []).filter((m) => !existingIds.has(m.id));
  }

  myPendingAttendee(item: ItineraryItem): ItineraryAttendee | null {
    const myId = this.authService.userId();
    return item.attendees.find((a) => a.memberId === myId && a.status === 'pending') ?? null;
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
      // F-287's flagship case, and it needs no race to reach: somebody invites
      // you to this event while your page still shows Join, the insert hits
      // 23505 on (itinerary_item_id, user_id), and before this the message said
      // "Try again" beside a Join button that would fail identically for ever.
      // The message now names what happened and the re-read makes the button
      // agree with it.
      //
      // Re-read BEFORE setting the message, throughout this file: the loaders
      // clear this same signal on success, so a message set first would be
      // wiped by the very refresh that makes it true.
      if (isStaleStateError(error)) {
        await this.loadItinerary();
      }
      this.setItineraryError(describeWriteError(error, "Couldn't join that event. Try again."));
      return;
    }

    this.setItineraryError(null);
    // The optimistic row freezes only the ID — freezing context.me() here
    // rendered a grey "?" for yourself whenever the roster was late (F-294).
    this.itinerary.update((items) =>
      items.map((i) =>
        i.id === itemId
          ? { ...i, attendees: [...i.attendees, { id: inserted.id, memberId: userId, status: 'accepted' as const }] }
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

    const attendee = item.attendees.find((a) => a.memberId === myId);
    if (!attendee) {
      return;
    }

    await this.deleteAttendeeRow(item.id, attendee.id);
  }

  /** Shared delete-by-id used by leave / decline / conflict-resolution. */
  /**
   * No read-back here, unlike finalizeAcceptInvite (F-112) — deliberately. A
   * zero-row delete and a successful delete leave the same truth: the attendee
   * row is gone. There is nothing to warn the user about.
   */
  private async deleteAttendeeRow(itemId: string, attendeeId: string): Promise<void> {
    const { error } = await this.supabase.client.from('itinerary_item_attendees').delete().eq('id', attendeeId);
    if (error) {
      // Without this the button appears to do nothing and the list still shows
      // you attending, until a reload contradicts what you just saw — which is
      // what the re-read below now spares the user (F-287).
      if (isStaleStateError(error)) {
        await this.loadItinerary();
      }
      this.setItineraryError(describeWriteError(error, "Couldn't update that event. Try again."));
      return;
    }

    this.setItineraryError(null);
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

  /**
   * Deletes an itinerary item outright (cascading its attendee rows) and tells
   * the deleter who was notified.
   *
   * That claim used to be false: the toast said "AB, CD were notified" and no
   * notification was written anywhere — the only delete trigger tombstoned the
   * chat message. `notify_attendees_of_itinerary_item_deletion` makes it true
   * (F-143), and the filter below is deliberately the same rule the trigger
   * uses — everyone but the person doing the deleting — so the sentence and
   * the rows cannot drift apart.
   *
   * Only the item's creator can delete it (RLS), so owner and actor are the
   * same person here; keying on the *current user* rather than on the owner
   * keeps that true if the delete policy ever widens.
   */
  private async removeItineraryItem(item: ItineraryItem): Promise<void> {
    const myId = this.authService.userId();
    // Resolved at COMPOSE time, deliberately (F-294's recorded decision): the
    // toast is a historical statement about a completed action, so a snapshot
    // is semantically right. The residual — a "?" initial if the roster is
    // somehow stale at the moment of deletion — is accepted; the alternative
    // (a toast whose names silently rewrite after it is on screen) is worse.
    const otherNames = item.attendees
      .filter((a) => a.memberId !== myId)
      .map((a) => this.context.resolveAuthor(a.memberId).initials);

    const { error } = await this.supabase.client.from('itinerary_items').delete().eq('id', item.id);
    if (error) {
      if (isStaleStateError(error)) {
        await this.loadItinerary();
      }
      this.setItineraryError(describeWriteError(error, "Couldn't delete that event. Try again."));
      return;
    }

    // Cleared on success like every other write here — without it a message
    // from an earlier failure outlives the condition it described (F-287).
    this.setItineraryError(null);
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

  // Editing an item (F-145)
  readonly editingItemId = signal<string | null>(null);
  readonly savingItem = signal(false);

  startEditingSelectedItem(): void {
    const item = this.selectedItem();
    if (!item || !this.context.isMe({ id: item.ownerId })) {
      return;
    }
    this.setItineraryError(null);
    this.confirmingDelete.set(false);
    this.editingItemId.set(item.id);
  }

  cancelEditingItem(): void {
    this.editingItemId.set(null);
  }

  /**
   * Saves an edit, routing through the same conflict check as creating.
   *
   * The item excludes itself from that check (see findConflicts), so only a
   * genuine clash with something else the user is attending stops the save.
   */
  editItem(itemId: string, date: string, startTime: string, endTime: string, title: string): void {
    const conflicts = this.findConflicts(date, startTime, endTime, itemId);

    if (conflicts.length === 0) {
      void this.finalizeEditItineraryItem(itemId, date, startTime, endTime, title);
      return;
    }

    this.pendingConflict.set({ kind: 'edit', itemId, date, startTime, endTime, title, conflicts });
  }

  private async finalizeEditItineraryItem(
    itemId: string,
    date: string,
    startTime: string,
    endTime: string,
    title: string,
  ): Promise<void> {
    this.savingItem.set(true);
    await this.updateItineraryItem(itemId, date, startTime, endTime, title);
    this.savingItem.set(false);
  }

  private async updateItineraryItem(
    itemId: string,
    date: string,
    startTime: string,
    endTime: string,
    title: string,
  ): Promise<void> {
    // Only the four columns the client holds a grant for. Naming any other —
    // is_private, experience_id, created_by — would fail at the privilege
    // layer rather than silently succeed, which is the point of pinning them
    // there instead of in the policy.
    const { data, error } = await this.supabase.client
      .from('itinerary_items')
      .update({ title, item_date: date, start_time: startTime, end_time: endTime })
      .eq('id', itemId)
      .select('id');

    // Same read-back as finalizeAcceptInvite (F-112): a zero-row update is a
    // 200 with an empty body, not an error, so RLS refusing the write and the
    // item having been deleted both look like success from the status alone.
    if (error || !data || data.length === 0) {
      this.setItineraryError("Couldn't save that event. It may have been deleted — reload to check.");
      return;
    }

    this.setItineraryError(null);
    this.editingItemId.set(null);
    this.itinerary.update((items) =>
      items.map((i) => (i.id === itemId ? { ...i, date, startTime, endTime, title } : i)),
    );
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
    const { data, error } = await this.supabase.client
      .from('itinerary_item_attendees')
      .update({ status: 'accepted' })
      .eq('id', attendeeId)
      .select('id');

    // A zero-row update is a 200 with an empty body, not an error: the item and
    // its attendee rows may have been deleted between opening the modal and
    // clicking accept. Without the read-back the UI flipped to "Leave event"
    // for an event that no longer exists, and that belief then drove hasJoined
    // and findConflicts (F-112).
    if (error || !data || data.length === 0) {
      this.setItineraryError("Couldn't accept that invite. It may have been deleted — reload to check.");
      return;
    }

    this.setItineraryError(null);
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
      // A batch insert, so this is all-or-nothing at the message level: against
      // a member who has left it is a 42501, and the re-read is the only thing
      // that establishes which invitations actually exist (F-287).
      if (isStaleStateError(error)) {
        await this.loadItinerary();
      }
      this.inviteMembersError.set(describeWriteError(error, "Couldn't send invites. Try again."));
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
                  memberId: row.user_id,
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
    if (pending.kind === 'create' || pending.kind === 'edit') {
      return { title: pending.title, date: pending.date, startTime: pending.startTime, endTime: pending.endTime };
    }
    const item = this.itinerary().find((i) => i.id === pending.itemId);
    return item ? { title: item.title, date: item.date, startTime: item.startTime, endTime: item.endTime } : null;
  });

  /**
   * Items the current user is already attending that overlap this slot.
   *
   * `exceptItemId` excludes the item being edited: it is on the calendar
   * already and the user is its attendee, so without this every edit — even
   * one that only fixes a typo — would report the item as conflicting with
   * itself and offer to delete it.
   */
  private findConflicts(date: string, startTime: string, endTime: string, exceptItemId?: string): ItineraryItem[] {
    const start = timeToMinutes(startTime);
    const end = timeToMinutes(endTime);
    const myId = this.authService.userId();

    return this.itinerary().filter((item) => {
      const amAttending = item.attendees.some((a) => a.memberId === myId && a.status === 'accepted');
      if (item.id === exceptItemId || item.date !== date || !myId || !amAttending) {
        return false;
      }
      const itemStart = timeToMinutes(item.startTime);
      const itemEnd = timeToMinutes(item.endTime);
      return start < itemEnd && itemStart < end;
    });
  }

  /**
   * Schedules an item promoted from an idea, keeping the link back via
   * sourceIdeaId. The one entry point IdeasStore uses — everything else about
   * creating an item, including conflict resolution, stays private in here.
   */
  planItemFromIdea(
    date: string,
    startTime: string,
    endTime: string | null,
    title: string,
    isPrivate: boolean,
    inviteeIds: string[],
    sourceIdeaId: string,
  ): void {
    this.tryCreateItineraryItem(date, startTime, endTime, title, isPrivate, inviteeIds, sourceIdeaId);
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
      if (conflict.ownerId === myId) {
        // I own this conflicting item — "leaving" it wouldn't actually hide
        // it (itineraryDays always shows an item to its owner regardless of
        // attendance), so the only way to genuinely remove it is deleting
        // it outright, same as the item-detail modal's delete action.
        await this.removeItineraryItem(conflict);
      } else {
        const attendee = conflict.attendees.find((a) => a.memberId === myId);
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
    } else if (pending.kind === 'edit') {
      await this.finalizeEditItineraryItem(
        pending.itemId,
        pending.date,
        pending.startTime,
        pending.endTime,
        pending.title,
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
    if (!this.context.experience || !userId) {
      return null;
    }

    const { data: inserted, error: insertError } = await this.supabase.client
      .from('itinerary_items')
      .insert({
        experience_id: this.context.experience.id,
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
      // Re-read BEFORE setting any message: loadItinerary() clears the same
      // signal, so a message set first is wiped by the refresh that makes it
      // true (F-287). It matters more here than anywhere — this whole defect is
      // that the tab is stale, so the re-read is what makes the idea show as
      // already scheduled instead of leaving the refusal as the only signal.
      if (isStaleStateError(insertError)) {
        await this.loadItinerary();
      }

      // F-289: someone ELSE promoted this idea while this tab was stale. The
      // shared "you've already done that" would name the wrong person, so this
      // is the caller's own wording — the case isUniqueViolationOn exists for.
      if (isUniqueViolationOn(insertError, ONE_ITEM_PER_IDEA_INDEX)) {
        this.setItineraryError('Someone already added that idea to the itinerary.');
        return null;
      }

      // Through describeWriteError (F-155): a title over the length cap, a
      // deleted experience, or an expired session each get their specific
      // explanation instead of a "Try again" that cannot work.
      this.setItineraryError(describeWriteError(insertError, "Couldn't create that event. Try again."));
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
        this.setItineraryError('Event created, but some invites failed to send.');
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
    } else {
      // The event exists — the insert succeeded and the chat trigger has
      // already announced it. Only the read back failed, so saying nothing
      // would show the event in Chat and not on the calendar, and the user
      // would create it a second time (F-223).
      this.setItineraryError("Event created, but the itinerary couldn't be refreshed — reload to see it.");
    }
    return item;
  }
}
