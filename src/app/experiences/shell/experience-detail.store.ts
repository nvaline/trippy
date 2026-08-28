import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { describeRpcWriteError, describeWriteError, isStaleStateError } from '../../core/supabase-error';
import { EditExperienceInput, ExperienceMediaDeleteError, ExperienceService } from '../../dashboard/experience.service';
import { isExperienceOrganiser } from '../../dashboard/experience';
import { FriendsService } from '../../friends/friends.service';
import { BlocksService } from '../../friends/blocks.service';
import { MemberInvitesService, PendingMemberInvite } from './member-invites.service';
import { invitableFriends } from './invitable-friends';
import { ExperienceContext } from './experience-context';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { Coordinates, GeocodingService } from '../../map/geocoding.service';

/**
 * The experience shell: the two things that act on the experience itself rather
 * than on anything inside it — deleting it, and its invite link.
 *
 * What's left after chat, photos, itinerary and ideas moved into their own
 * stores. Kept separate from ExperienceContext because that holds identity and
 * lookups with no state of its own, while this owns modal state and writes.
 */
@Injectable()
export class ExperienceDetailStore {
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);
  private readonly friendsService = inject(FriendsService);
  private readonly memberInvitesService = inject(MemberInvitesService);
  private readonly blocks = inject(BlocksService);
  private readonly context = inject(ExperienceContext);
  private readonly signedUrls = inject(SignedUrlCache);
  private readonly geocodingService = inject(GeocodingService);

  private get experience() {
    return this.context.experience;
  }

  // Delete experience (creator-only)
  readonly isCreator = computed(() => !!this.experience && this.experience.createdBy === this.authService.userId());
  readonly confirmingExperienceDelete = signal(false);
  readonly deletingExperience = signal(false);
  readonly deleteExperienceError = signal<string | null>(null);

  // ---- the two-step delete confirmation -----------------------------------
  //
  // Deleting an experience destroys every photo, message, plan and expense in
  // it for everyone, and there is no undo — the one action in the app whose
  // cost is unbounded and unrecoverable. It used to sit behind a single button
  // on the cover image, one tap from a mis-tap.
  //
  // Now it is reached only from inside the edit dialog, and asks for two
  // different kinds of confirmation: typing the word (which a reflex cannot
  // produce) and then a deliberate final press. The two are separate steps
  // rather than one screen because the second exists to be read after the first
  // has been satisfied — a warning above a button you have already enabled is a
  // warning nobody re-reads.

  /** `warn` asks for the typed word; `confirm` is the last press. */
  readonly deleteStep = signal<'warn' | 'confirm'>('warn');
  readonly deleteTyped = signal('');

  /** The word, case- and whitespace-insensitively: this is a speed bump, not a spelling test. */
  readonly deleteWordMatches = computed(() => this.deleteTyped().trim().toLowerCase() === 'delete');

  /** Opens the dialog from a clean slate — a previous abandoned attempt must not carry over. */
  openExperienceDelete(): void {
    this.deleteStep.set('warn');
    this.deleteTyped.set('');
    this.deleteExperienceError.set(null);
    this.confirmingExperienceDelete.set(true);
  }

  closeExperienceDelete(): void {
    this.confirmingExperienceDelete.set(false);
    this.deleteStep.set('warn');
    this.deleteTyped.set('');
  }

  /** Only reachable once the word is typed; the guard is here as well as in the template. */
  proceedToFinalConfirmation(): void {
    if (this.deleteWordMatches()) {
      this.deleteStep.set('confirm');
    }
  }

  // ---- the members sheet, leaving, and removing (F-236 / F-144) -----------

  readonly membersOpen = signal(false);
  /** Which member has a pending "Remove" confirmation, by user id. */
  readonly confirmingRemovalId = signal<string | null>(null);
  /** Which member has a pending "Make owner" confirmation, by user id. */
  readonly confirmingTransferId = signal<string | null>(null);
  /** Which member has a pending "Block" confirmation, by user id (AS-10). */
  readonly confirmingBlockId = signal<string | null>(null);
  /** True once Leave has been pressed once and is awaiting confirmation. */
  readonly confirmingLeave = signal(false);
  readonly leaving = signal(false);
  readonly membersError = signal<string | null>(null);

  /** The block filter set, exposed so the sheet can render Block vs Unblock per row. */
  readonly blockedIds = this.blocks.blockedIds;

  /** Block a member from the sheet. BlocksService re-reads; content vanishes via the store filters. */
  async blockMember(userId: string): Promise<void> {
    this.membersError.set(null);
    try {
      await this.blocks.block(userId);
    } catch (error) {
      // Through the F-287 policy: BlocksService throws the raw Supabase
      // error precisely so this can route on its code, and a stale failure
      // re-reads the list the sheet renders Block/Unblock from.
      if (isStaleStateError(error)) {
        await this.blocks.load();
      }
      this.membersError.set(describeWriteError(error, "Couldn't block that member. Try again."));
      return;
    }
    this.confirmingBlockId.set(null);
  }

  async unblockMember(userId: string): Promise<void> {
    this.membersError.set(null);
    try {
      await this.blocks.unblock(userId);
    } catch (error) {
      if (isStaleStateError(error)) {
        await this.blocks.load();
      }
      this.membersError.set(describeWriteError(error, "Couldn't unblock them. Try again."));
    }
  }

  openMembers(): void {
    this.membersOpen.set(true);
    this.resetMemberPrompts();
  }

  closeMembers(): void {
    this.membersOpen.set(false);
    this.resetMemberPrompts();
  }

  private resetMemberPrompts(): void {
    this.confirmingRemovalId.set(null);
    this.confirmingTransferId.set(null);
    this.confirmingBlockId.set(null);
    this.confirmingLeave.set(false);
    this.membersError.set(null);
  }

  /**
   * Re-read the roster when a failed membership write says our copy is wrong —
   * a member already removed by another organiser, a role already changed
   * (F-287).
   *
   * The sheet renders every control off that roster, so leaving it stale means
   * continuing to offer the exact action the server just refused.
   */
  private async reconcileRoster(error: unknown): Promise<void> {
    if (isStaleStateError(error)) {
      await this.experienceService.load();
    }
  }

  /**
   * Whether the viewer may remove other people — mirroring
   * `is_experience_admin` so the sheet never offers a press the server would
   * refuse, the rule `ShoppingStore.canCheck` already follows.
   *
   * Written against the role rather than `createdBy`, which is why it needed
   * no change when F-144 made `admin` assignable: a promoted admin gets Remove
   * because the server now says yes to them.
   */
  readonly canRemoveOthers = computed(() => isExperienceOrganiser(this.experience, this.authService.userId()));

  /**
   * Whether the viewer may change roles or hand the trip over — owner ONLY,
   * deliberately narrower than `canRemoveOthers`: the server refuses an admin
   * who tries to mint peers, so the sheet never offers it (F-144).
   */
  readonly canManageRoles = computed(() => {
    const me = this.experience?.members.find((member) => member.id === this.authService.userId());
    return me?.role === 'owner';
  });

  async setMemberRole(userId: string, role: 'admin' | 'member'): Promise<void> {
    if (!this.experience || !this.canManageRoles()) {
      return;
    }

    this.membersError.set(null);
    try {
      await this.experienceService.setMemberRole(this.experience.id, userId, role);
    } catch (error) {
      // An RPC that throws its raw Supabase error, so its own refusals reach
      // the user — and the roster is re-read when the failure says ours is
      // wrong, so the sheet stops offering a control the server just refused
      // (F-287).
      await this.reconcileRoster(error);
      this.membersError.set(describeRpcWriteError(error, "Couldn't change that member's role. Try again."));
    }
  }

  async transferOwnership(userId: string): Promise<void> {
    // Re-checked here rather than trusted from the template: handing the trip
    // over is not undoable by the caller — only the NEW owner can hand it
    // back — so the confirm step is a guarantee, not a UI state.
    if (!this.experience || !this.canManageRoles() || this.confirmingTransferId() !== userId) {
      return;
    }

    this.membersError.set(null);
    try {
      await this.experienceService.transferOwnership(this.experience.id, userId);
    } catch (error) {
      await this.reconcileRoster(error);
      this.membersError.set(describeRpcWriteError(error, "Couldn't make them the owner. Try again."));
      return;
    }

    this.confirmingTransferId.set(null);
  }

  /** The owner cannot leave; the server refuses it and so does the sheet. */
  readonly canLeave = computed(() => {
    const me = this.experience?.members.find((member) => member.id === this.authService.userId());
    return !!me && me.role !== 'owner';
  });

  async leaveExperience(): Promise<void> {
    // Re-checked here rather than trusted from the template: this is a call
    // that ends the viewer's access, and a hidden button is a UI state rather
    // than a guarantee.
    if (!this.experience || !this.confirmingLeave() || !this.canLeave()) {
      return;
    }
    const me = this.authService.userId();
    if (!me) {
      return;
    }

    this.leaving.set(true);
    this.membersError.set(null);

    try {
      await this.experienceService.removeMember(this.experience.id, me);
    } catch (error) {
      // The owner case is worth distinguishing: it is a rule the user can act
      // on, where a generic failure invites a pointless retry. Kept ahead of
      // the helper because it reads the message rather than a code.
      const message = error instanceof Error ? error.message : '';
      await this.reconcileRoster(error);
      this.membersError.set(
        message.includes('owner')
          ? "You can't leave an experience you own. Delete it instead, or hand it over first."
          : describeRpcWriteError(error, "Couldn't leave this experience. Try again."),
      );
      this.leaving.set(false);
      return;
    }

    // Drop this client's signed URLs for the experience being left (F-189).
    // Nothing server-side can revoke a signed URL — its expiry is the only
    // thing that stops it — but the leaver's own copy can stop being held, and
    // that is the one part of F-189 that is closable rather than merely
    // shortened.
    this.signedUrls.forgetExperience(this.experience.id);

    // Navigate immediately. The page the user is standing on became unreadable
    // the moment their row went — staying here means an RLS-empty screen,
    // which reads as a bug rather than as having left.
    this.router.navigate(['/dashboard']);
  }

  async removeMember(userId: string): Promise<void> {
    if (!this.experience || !this.canRemoveOthers() || this.confirmingRemovalId() !== userId) {
      return;
    }

    this.membersError.set(null);
    try {
      await this.experienceService.removeMember(this.experience.id, userId);
    } catch (error) {
      await this.reconcileRoster(error);
      this.membersError.set(describeRpcWriteError(error, "Couldn't remove that member. Try again."));
      return;
    }

    this.confirmingRemovalId.set(null);
  }

  async deleteExperience(): Promise<void> {
    // Both gates re-checked here, not just in the template: this is the call
    // that cannot be taken back, and a disabled button is a UI state rather
    // than a guarantee.
    if (!this.experience || !this.isCreator() || !this.deleteWordMatches() || this.deleteStep() !== 'confirm') {
      return;
    }

    this.deletingExperience.set(true);
    this.deleteExperienceError.set(null);

    try {
      await this.experienceService.deleteExperience(this.experience.id);
      this.router.navigate(['/dashboard']);
    } catch (error) {
      // Worth distinguishing: on a media failure nothing at all was deleted and
      // retrying is safe, which a generic "failed, try again" doesn't convey.
      this.deleteExperienceError.set(
        error instanceof ExperienceMediaDeleteError
          ? "Couldn't remove some of this experience's photos, so it wasn't deleted. Check your connection and try again."
          : 'Failed to delete experience. Please try again.',
      );
      this.deletingExperience.set(false);
    }
  }

  // Edit experience (creator-only, F-142)
  readonly editingExperience = signal(false);
  readonly savingExperience = signal(false);
  readonly editExperienceError = signal<string | null>(null);

  openEditExperience(): void {
    this.editExperienceError.set(null);
    this.editingExperience.set(true);
  }

  closeEditExperience(): void {
    this.editingExperience.set(false);
  }

  /**
   * Returns true when the edit was saved, so the caller can close the form
   * only on success and leave the user's typing in place on failure.
   *
   * `pickedCoords` is the location autocomplete's output: exact coordinates
   * for a picked suggestion, null for free text. update_experience clears the
   * row's lat/lng whenever the location text changes (they are a cache of the
   * OLD location), so the picked coordinates are written back AFTER the save —
   * and best-effort on purpose: a saved edit must never report failure over an
   * enhancement, and free-typed locations keep the map's geocode-on-view
   * fallback exactly as before.
   */
  async saveExperience(input: EditExperienceInput, pickedCoords: Coordinates | null = null): Promise<boolean> {
    const experience = this.experience;
    if (!experience || !this.isCreator() || this.savingExperience()) {
      return false;
    }

    this.savingExperience.set(true);
    this.editExperienceError.set(null);
    try {
      await this.experienceService.updateExperience(experience.id, input);
      if (pickedCoords && input.location.trim()) {
        try {
          await this.geocodingService.persistCoordinates(experience.id, pickedCoords.lat, pickedCoords.lng);
          this.experienceService.updateExperienceCoordinates(experience.id, pickedCoords.lat, pickedCoords.lng);
        } catch {
          // The map geocodes the location text on first view instead.
        }
      }
      this.editingExperience.set(false);
      return true;
    } catch (error) {
      this.editExperienceError.set(describeWriteError(error, "Couldn't save those changes. Try again."));
      return false;
    } finally {
      this.savingExperience.set(false);
    }
  }

  // Invite people
  readonly invitingOpen = signal(false);
  readonly inviteLink = signal<string | null>(null);
  readonly inviteLoading = signal(false);
  readonly inviteError = signal<string | null>(null);
  readonly inviteCopied = signal(false);
  /** When the current link actually dies — a reused token may have far less than 7 days left. */
  readonly inviteExpiresAt = signal<Date | null>(null);

  // Friend invites (F-150): one row per friend, sent from the modal; the
  // friend accepts from their dashboard. "Friends only" and "not already a
  // member" are enforced by the insert policy — the filtering here just keeps
  // the picker honest about who is left to invite.
  readonly pendingFriendInvites = signal<PendingMemberInvite[]>([]);
  /** True when the pending list couldn't be read, so the picker is knowingly incomplete (F-224). */
  readonly pendingInvitesLoadFailed = signal(false);
  readonly friendInviteError = signal<string | null>(null);
  readonly sendingFriendInviteIds = signal<ReadonlySet<string>>(new Set());
  readonly revokingFriendInviteIds = signal<ReadonlySet<string>>(new Set());

  readonly invitableFriends = computed(() =>
    invitableFriends(
      this.friendsService.friends().map((f) => f.user),
      this.experience?.members.map((m) => m.id) ?? [],
      this.pendingFriendInvites().map((i) => i.invitee.id),
    ),
  );

  async openInviteModal(): Promise<void> {
    this.invitingOpen.set(true);
    this.inviteCopied.set(false);
    if (!this.experience) {
      return;
    }

    void this.loadPendingFriendInvites();

    if (this.inviteLink()) {
      return;
    }

    this.inviteLoading.set(true);
    this.inviteError.set(null);
    try {
      const invite = await this.experienceService.getOrCreateInviteLink(this.experience.id);
      this.inviteLink.set(invite.url);
      this.inviteExpiresAt.set(invite.expiresAt);
    } catch (err) {
      // Through the describer, so the demo account's refusal (it may read a
      // live link but not mint one) says so instead of "try again".
      this.inviteError.set(describeWriteError(err, 'Could not create an invite link. Please try again.'));
    } finally {
      this.inviteLoading.set(false);
    }
  }

  private async loadPendingFriendInvites(): Promise<void> {
    if (!this.experience) {
      return;
    }
    this.pendingInvitesLoadFailed.set(false);
    try {
      this.pendingFriendInvites.set(await this.memberInvitesService.pendingForExperience(this.experience.id));
    } catch {
      // Not auxiliary, which an earlier comment here claimed: this list is one
      // of the two exclusion sets invitableFriends() consumes, so losing it
      // puts already-invited friends back in the picker, where every click
      // fails on the unique constraint and reads as "couldn't send" for an
      // invite that was in fact already sent (F-224). Say so instead.
      this.pendingInvitesLoadFailed.set(true);
    }
  }

  async sendFriendInvite(friendUserId: string): Promise<void> {
    if (!this.experience || this.sendingFriendInviteIds().has(friendUserId)) {
      return;
    }

    this.sendingFriendInviteIds.update((ids) => new Set(ids).add(friendUserId));
    this.friendInviteError.set(null);
    try {
      await this.memberInvitesService.invite(this.experience.id, friendUserId);
    } catch (error) {
      this.friendInviteError.set(describeWriteError(error, "Couldn't send the invitation. Try again."));
      // Re-read regardless of which way it failed: an invitation that already
      // exists and one whose invitee has left both leave the picker offering a
      // name it should not (F-287).
      await this.loadPendingFriendInvites();
      return;
    } finally {
      this.sendingFriendInviteIds.update((ids) => {
        const next = new Set(ids);
        next.delete(friendUserId);
        return next;
      });
    }

    // Outside the try, deliberately: this used to be the last statement inside
    // it, so a failed re-read after a *successful* invite was reported as a
    // failed invite — the message contradicting what the server had already
    // accepted (F-287). It swallows its own failure into
    // pendingInvitesLoadFailed, so it cannot throw here.
    await this.loadPendingFriendInvites();
  }

  async revokeFriendInvite(inviteId: string): Promise<void> {
    if (this.revokingFriendInviteIds().has(inviteId)) {
      return;
    }

    this.revokingFriendInviteIds.update((ids) => new Set(ids).add(inviteId));
    this.friendInviteError.set(null);
    try {
      await this.memberInvitesService.revoke(inviteId);
    } catch (error) {
      this.friendInviteError.set(describeWriteError(error, "Couldn't cancel the invitation. Try again."));
      await this.loadPendingFriendInvites();
      return;
    } finally {
      this.revokingFriendInviteIds.update((ids) => {
        const next = new Set(ids);
        next.delete(inviteId);
        return next;
      });
    }

    // Outside the try, for the reason sendFriendInvite records above.
    await this.loadPendingFriendInvites();
  }

  closeInviteModal(): void {
    this.invitingOpen.set(false);
    this.confirmingRevoke.set(false);
  }

  /**
   * The clipboard carries a sentence, not a naked URL (F-246).
   *
   * This used to copy the bare link, so a group chat saw an unexplained UUID
   * — and until the same finding's `index.html` block, no preview either.
   * The static unfurl card is product-level and cannot name the experience,
   * because unfurlers do not run JavaScript and there is no prerendering; this
   * line is what actually says *which trip*, and it works in clients that
   * render no preview at all.
   */
  async copyInviteLink(): Promise<void> {
    const link = this.inviteLink();
    if (!link) {
      return;
    }
    const name = this.experience?.name;
    await navigator.clipboard.writeText(name ? `Join "${name}" on trippy: ${link}` : link);
    this.inviteCopied.set(true);
  }

  /**
   * Whether the OS share sheet exists here (F-251). Read at construction:
   * browsers do not grow or lose navigator.share mid-session, and a field the
   * template reads beats re-probing per change-detection. `typeof … ===
   * 'function'` rather than `'share' in navigator`, so a spec can turn it off
   * by defining an undefined own property — `in` walks the prototype chain and
   * cannot be stubbed away.
   */
  readonly canShareInvite = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  /**
   * Hand the invite to the OS share sheet (F-251) — texts, WhatsApp, whatever
   * the group actually uses — instead of copy-then-leave-then-paste. The
   * clipboard path stays as the fallback and the desktop affordance.
   *
   * `title`/`text` are F-246's second half arriving through a better door: a
   * share target that renders text shows *which trip* this is, and one that
   * only takes the URL still carries the link that has to work.
   */
  async shareInviteLink(): Promise<void> {
    const link = this.inviteLink();
    if (!link || !this.canShareInvite) {
      return;
    }
    const name = this.experience?.name;
    try {
      await navigator.share({
        title: 'trippy',
        text: name ? `Join "${name}" on trippy` : 'Join me on trippy',
        url: link,
      });
    } catch {
      // Deliberately NO error state: closing the share sheet rejects the
      // promise, and a user changing their mind is not a failure (the F-239
      // rejection-path rule). A real inability to share leaves Copy sitting
      // right beside this button.
    }
  }

  readonly revokingInvite = signal(false);

  /**
   * Two-step, like every other destructive action in the app (F-101).
   *
   * Revoking is irreversible and it breaks a link that may already be in
   * someone's inbox — yet it was a single unconfirmed tap on an 85x16px target,
   * while deleting an *idea* has a confirm step. Cleared whenever the modal
   * closes so a stray "Confirm" is never waiting on next open.
   */
  readonly confirmingRevoke = signal(false);

  /** Invalidates the current link so a leaked one stops working. A new link is minted on next open. */
  async revokeInviteLink(): Promise<void> {
    if (!this.experience || this.revokingInvite()) {
      return;
    }

    this.revokingInvite.set(true);
    this.confirmingRevoke.set(false);
    this.inviteError.set(null);
    try {
      await this.experienceService.revokeInviteLinks(this.experience.id);
      this.inviteLink.set(null);
      this.inviteExpiresAt.set(null);
      this.inviteCopied.set(false);
    } catch {
      this.inviteError.set('Could not revoke the link. Please try again.');
    } finally {
      this.revokingInvite.set(false);
    }
  }
}
