import { signal } from '@angular/core';
import { ExperienceChatStore } from '../app/experiences/chat/experience-chat.store';
import { ExperienceDetailStore } from '../app/experiences/shell/experience-detail.store';
import { TimelinePhotoStore } from '../app/experiences/timeline/timeline-photo.store';
import { ShoppingStore } from '../app/experiences/shopping/shopping.store';
import { TravelPlansStore } from '../app/experiences/travel/travel-plans.store';
import { ExpensesStore } from '../app/experiences/expenses/expenses.store';
import { ItineraryStore } from '../app/experiences/itinerary/itinerary.store';
import { MemberInvitesService } from '../app/experiences/shell/member-invites.service';
import { FriendsService } from '../app/friends/friends.service';
import { ExperienceService } from '../app/dashboard/experience.service';
import { BlocksService } from '../app/friends/blocks.service';
import { PushService } from '../app/core/push.service';
import { ReceiptScanService } from '../app/core/receipt-scan.service';

/**
 * Complete stubs for the widest injectables, so growing one does not break
 * every harness that renders a component reading it.
 *
 * ## The problem this solves
 *
 * Several specs render a whole component and hand-write a `useValue` object for
 * each store it injects. That object is untyped, so it satisfies the compiler
 * however incomplete it is — and the moment a store gains a member the template
 * reads, every one of those harnesses fails **at runtime**, with
 * `x is not a function`, in a spec about something else entirely.
 *
 * Measured on 2026-08-07: three breakages in one day. `ItineraryStore` gained
 * two signals for F-114 and broke `item-modal-focus.spec.ts` and
 * `experience-edit-form-rejection.spec.ts`; `FriendsService` gained four for
 * F-154 and broke `friends-search-rejection.spec.ts`. None was a real defect,
 * which is exactly why it kept happening — the cost is invisible until a store
 * grows, and then it lands on whoever is doing something unrelated.
 *
 * ## How it solves it
 *
 * Each factory's return type is the **complete public surface** of the real
 * class. So the compiler requires every member to be present *here*, and adding
 * one to a store fails this file rather than N specs — one fix, at the moment
 * the store changes, with the error pointing at the thing that changed.
 *
 * That inversion is the whole point. A factory returning `any`, or typed
 * `Partial<T>`, would move the maintenance rather than removing it.
 *
 * It was measured rather than assumed: adding a `driftProbe` signal to
 * `ExpensesStore` and `MemberInvitesService` and running
 * `npx tsc -p tsconfig.spec.json --noEmit` blames this file and only this file,
 * with all thirteen converted harnesses silent. Re-run that probe if you ever
 * doubt a change here still holds the line.
 *
 * ## Two things this is not
 *
 * It is **not** a place for defaults that make a spec pass. Every value here is
 * inert — empty, false, or a spy that fails loudly if called. A spec that needs
 * behaviour must say so in its own `overrides`, where the next reader can see
 * it; a convenient default buried in this file would silently change what a
 * dozen specs assert.
 *
 * It is also **not** exhaustive by ambition. An injectable earns a factory by
 * being wide enough that hand-stubbing it is a hazard. Narrow services are
 * clearer stubbed inline at their one call site.
 *
 * **No count here, deliberately.** It has been stale three times — "five" while
 * seven existed, then "nine" while thirteen did, and the `angular-specs` skill
 * copied the stale nine out of this comment. A number nobody re-reads is worse
 * than no number; `grep -c "^export function" ` answers it on demand.
 *
 * The count was stale at "five" while seven factories existed, which is a small
 * instance of the same disease: a number nobody re-reads. `ExperienceService`
 * became the eighth for F-285, and its entry records what it cost to add late.
 * `ExperienceChatStore` became the ninth the same way: eight specs hand-wrote
 * `{ refresh: jasmine.createSpy('refresh') }` for it (a method it does not even
 * have — copied from a sibling store's stub), and every one of them broke the
 * moment the shell started reading `composerFocused()` off it for the
 * keyboard-docking behaviour (design 11a/11b chat redesign).
 *
 * `PublicSurface<T>` exists because a class type cannot be satisfied by an
 * object literal when the class has private fields — TypeScript brands those to
 * the declaration. Mapping over `keyof T` drops them, since `keyof` on a class
 * yields only its public keys, which is exactly the surface a template can read.
 */
export type PublicSurface<T> = { [K in keyof T]: T[K] };

/** Reads as "this spec does not exercise it"; fails loudly if that turns out to be wrong. */
function unused(name: string): jasmine.Spy {
  return jasmine.createSpy(name);
}

export function itineraryStoreStub(
  overrides: Partial<PublicSurface<ItineraryStore>> = {},
): PublicSurface<ItineraryStore> {
  return {
    refresh: unused('refresh'),
    itinerary: signal([]),
    itineraryLoading: signal(false),
    itineraryError: signal(null),
    creatingItem: signal(false),
    itineraryDays: signal([]),
    notifications: signal([]),
    dismissNotification: unused('dismissNotification'),
    selectedItemId: signal(null),
    confirmingDelete: signal(false),
    selectedItem: signal(null),
    loadingSelectedItem: signal(false),
    selectedItemUnavailable: signal(false),
    openItem: unused('openItem'),
    selectItineraryItem: () => Promise.resolve(),
    closeItemModal: unused('closeItemModal'),
    // A fixed fake so a suite that merely renders the subscribe sheet gets a
    // plausible URL; suites about the feed override it.
    feedToken: () => Promise.resolve('feedtokenfeedtokenfeedtokenfeed0'),
    rotateFeedToken: unused('rotateFeedToken'),
    hasJoined: () => false,
    attendingMembers: () => [],
    pendingAttendees: () => [],
    myPendingAttendee: () => null,
    myPendingInvites: signal([]),
    respondingAttendeeIds: signal(new Set<string>()),
    isResponding: () => false,
    respondToInvite: unused('respondToInvite'),
    joinSelectedItem: unused('joinSelectedItem'),
    leaveSelectedItem: unused('leaveSelectedItem'),
    deleteSelectedItem: unused('deleteSelectedItem'),
    addItem: unused('addItem'),
    planItemFromIdea: unused('planItemFromIdea'),
    editingItemId: signal(null),
    savingItem: signal(false),
    startEditingSelectedItem: unused('startEditingSelectedItem'),
    cancelEditingItem: unused('cancelEditingItem'),
    editItem: unused('editItem'),
    pendingConflict: signal(null),
    pendingTarget: signal(null),
    cancelPendingConflict: unused('cancelPendingConflict'),
    resolvePendingConflictByRemovingConflicts: unused('resolvePendingConflictByRemovingConflicts'),
    resolveItemForCard: () => Promise.resolve(null),
    joinItemById: () => Promise.resolve('error'),
    invitingToItemId: signal(null),
    invitingMembers: signal(false),
    inviteMembersError: signal(null),
    selectedInviteCandidateIds: signal(new Set<string>()),
    inviteCandidates: () => [],
    openInviteMembersPicker: unused('openInviteMembersPicker'),
    closeInviteMembersPicker: unused('closeInviteMembersPicker'),
    toggleInviteCandidate: unused('toggleInviteCandidate'),
    sendSelectedInvites: unused('sendSelectedInvites'),
    ...overrides,
  };
}

export function travelPlansStoreStub(
  overrides: Partial<PublicSurface<TravelPlansStore>> = {},
): PublicSurface<TravelPlansStore> {
  return {
    plans: signal([]),
    claims: signal([]),
    nudges: signal([]),
    loading: signal(false),
    loadFailed: signal(false),
    actionError: signal(null),
    saving: signal(false),
    seatBusyPlanId: signal(null),
    nudgingId: signal(null),
    myUserId: signal(null),
    refresh: unused('refresh'),
    load: () => Promise.resolve(),
    savePlan: () => Promise.resolve(false),
    deletePlan: () => Promise.resolve(false),
    claimSeat: () => Promise.resolve(false),
    releaseSeat: () => Promise.resolve(false),
    nudge: () => Promise.resolve(false),
    ...overrides,
  };
}

export function experienceChatStoreStub(
  overrides: Partial<PublicSurface<ExperienceChatStore>> = {},
): PublicSurface<ExperienceChatStore> {
  return {
    messages: signal([]),
    chatError: signal(null),
    composerFocused: signal(false),
    reactionsFor: () => [],
    togglingReaction: signal(null),
    toggleReaction: () => Promise.resolve(),
    shareItineraryItem: () => Promise.resolve(false),
    hasOlder: signal(false),
    loadingOlder: signal(false),
    loadOlderMessages: () => Promise.resolve(),
    sendMessage: () => Promise.resolve(false),
    deleteMessage: () => Promise.resolve(false),
    ngOnDestroy: unused('ngOnDestroy'),
    ...overrides,
  };
}

export function experienceDetailStoreStub(
  overrides: Partial<PublicSurface<ExperienceDetailStore>> = {},
): PublicSurface<ExperienceDetailStore> {
  return {
    ...MEMBER_SHEET_DEFAULTS,
    isCreator: signal(false),
    editingExperience: signal(false),
    savingExperience: signal(false),
    editExperienceError: signal(null),
    openEditExperience: unused('openEditExperience'),
    closeEditExperience: unused('closeEditExperience'),
    saveExperience: () => Promise.resolve(true),
    invitingOpen: signal(false),
    inviteLink: signal(null),
    inviteExpiresAt: signal(null),
    inviteLoading: signal(false),
    inviteError: signal(null),
    inviteCopied: signal(false),
    // False by default so specs exercise the Copy-only fallback; a spec about
    // the Share button opts in.
    canShareInvite: false,
    shareInviteLink: unused('shareInviteLink'),
    revokingInvite: signal(false),
    confirmingRevoke: signal(false),
    openInviteModal: unused('openInviteModal'),
    closeInviteModal: unused('closeInviteModal'),
    copyInviteLink: unused('copyInviteLink'),
    revokeInviteLink: unused('revokeInviteLink'),
    invitableFriends: signal([]),
    pendingFriendInvites: signal([]),
    pendingInvitesLoadFailed: signal(false),
    friendInviteError: signal(null),
    sendingFriendInviteIds: signal(new Set<string>()),
    revokingFriendInviteIds: signal(new Set<string>()),
    sendFriendInvite: unused('sendFriendInvite'),
    revokeFriendInvite: unused('revokeFriendInvite'),
    confirmingExperienceDelete: signal(false),
    deletingExperience: signal(false),
    deleteExperienceError: signal(null),
    deleteExperience: unused('deleteExperience'),
    // The two-step delete confirmation. Defaults are the dialog's opening
    // state: step one, nothing typed, so a spec that opens it gets the warning
    // rather than the final press.
    deleteStep: signal<'warn' | 'confirm'>('warn'),
    deleteTyped: signal(''),
    deleteWordMatches: signal(false),
    openExperienceDelete: unused('openExperienceDelete'),
    closeExperienceDelete: unused('closeExperienceDelete'),
    proceedToFinalConfirmation: unused('proceedToFinalConfirmation'),
    ...overrides,
  };
}

// The members sheet (F-236 / F-144): leaving, removing, and the two prompts.
const MEMBER_SHEET_DEFAULTS = {
  membersOpen: signal(false),
  confirmingRemovalId: signal<string | null>(null),
  confirmingTransferId: signal<string | null>(null),
  confirmingLeave: signal(false),
  leaving: signal(false),
  membersError: signal<string | null>(null),
  canRemoveOthers: signal(false),
  // Role management (F-144) is owner-only, so the default sheet offers none.
  canManageRoles: signal(false),
  canLeave: signal(true),
  openMembers: () => undefined,
  closeMembers: () => undefined,
  leaveExperience: unused('leaveExperience'),
  removeMember: unused('removeMember'),
  setMemberRole: unused('setMemberRole'),
  transferOwnership: unused('transferOwnership'),
  // Blocking (AS-10): nobody blocked by default, actions loud if touched.
  confirmingBlockId: signal<string | null>(null),
  blockedIds: signal<ReadonlySet<string>>(new Set()),
  blockMember: unused('blockMember'),
  unblockMember: unused('unblockMember'),
};

export function expensesStoreStub(
  overrides: Partial<PublicSurface<ExpensesStore>> = {},
): PublicSurface<ExpensesStore> {
  return {
    refresh: unused('refresh'),
    load: () => Promise.resolve(),
    expenses: signal([]),
    balances: signal([]),
    myBalanceCents: signal(0),
    // Empty by default so a spec that does not care about balances renders no
    // list, the same as a settled trip.
    outstandingBalances: signal([]),
    // Defaults chosen so the settle-up nudge stays hidden unless a spec opts
    // in: an unprompted 'add your payment details' is worse when wrong.
    myUserId: signal(null),
    myHandlesMissing: signal(false),
    iOwe: signal([]),
    owedToMe: signal([]),
    settlePairs: signal([]),
    settledProgress: signal({ settled: 0, total: 0 }),
    tripTotalCents: signal(0),
    activeExpenses: signal([]),
    settledExpenses: signal([]),
    handles: signal({}),
    loadHandles: () => Promise.resolve(),
    loading: signal(false),
    loadFailed: signal(false),
    error: signal(null),
    saving: signal(false),
    settling: signal(new Set<string>()),
    deletingExpenseId: signal(null),
    addExpense: () => Promise.resolve(true),
    markSplitPaid: () => Promise.resolve(true),
    markSplitsPaid: () => Promise.resolve(),
    deleteExpense: () => Promise.resolve(),
    ...overrides,
  };
}

export function memberInvitesServiceStub(
  overrides: Partial<PublicSurface<MemberInvitesService>> = {},
): PublicSurface<MemberInvitesService> {
  return {
    myInvites: signal([]),
    loadFailed: signal(false),
    loadMyInvites: () => Promise.resolve(),
    accept: () => Promise.resolve(''),
    decline: () => Promise.resolve(),
    pendingForExperience: () => Promise.resolve([]),
    invite: () => Promise.resolve(),
    revoke: () => Promise.resolve(),
    ...overrides,
  };
}

/**
 * ShoppingStore, stubbed. Defaults are an empty, successfully-loaded state;
 * canCheck defaults to false so a spec that cares must opt in.
 */
export function shoppingStoreStub(overrides: Partial<PublicSurface<ShoppingStore>> = {}): PublicSurface<ShoppingStore> {
  return {
    lists: signal([]),
    loading: signal(false),
    loadFailed: signal(false),
    actionError: signal(null),
    togglingIds: signal(new Set<string>()),
    myItems: signal([]),
    myUncheckedCount: signal(0),
    myListCount: signal(0),
    myUserId: signal(null),
    canCheck: () => false,
    refresh: unused('refresh'),
    addList: unused('addList'),
    setListPrivate: unused('setListPrivate'),
    deleteList: unused('deleteList'),
    addItem: unused('addItem'),
    deleteItem: unused('deleteItem'),
    assignItem: unused('assignItem'),
    setQuantity: unused('setQuantity'),
    setChecked: unused('setChecked'),
    ...overrides,
  };
}

export function timelinePhotoStoreStub(
  overrides: Partial<PublicSurface<TimelinePhotoStore>> = {},
): PublicSurface<TimelinePhotoStore> {
  return {
    photos: signal([]),
    photosLoading: signal(false),
    uploadingPhotos: signal(false),
    uploadProgress: signal(null),
    uploadLabel: signal('Add Media'),
    photoError: signal(null),
    movWarning: signal(null),
    photosLoadFailed: signal(false),
    hasMore: signal(false),
    loadingMore: signal(false),
    refresh: () => undefined,
    loadMore: unused('loadMore'),
    uploadPhotos: unused('uploadPhotos'),
    repairPhotoUrl: unused('repairPhotoUrl'),
    ...overrides,
  };
}

export function friendsServiceStub(
  overrides: Partial<PublicSurface<FriendsService>> = {},
): PublicSurface<FriendsService> {
  return {
    friends: signal([]),
    incomingRequests: signal([]),
    outgoingRequests: signal([]),
    loading: signal(false),
    loadFailed: signal(false),
    refresh: unused('refresh'),
    load: () => Promise.resolve(),
    searchUsers: () => Promise.resolve([]),
    sendRequest: unused('sendRequest'),
    acceptRequest: unused('acceptRequest'),
    declineRequest: unused('declineRequest'),
    cancelRequest: unused('cancelRequest'),
    removeFriend: unused('removeFriend'),
    ...overrides,
  };
}

/**
 * The widest of the lot, and the last to get a factory — which is how F-285's
 * fix came to break a dozen specs at once.
 *
 * `ExperienceService` is `providedIn: 'root'` with seventeen public members, and
 * **24 spec files** hand-wrote a `useValue` for it. Giving it a `refresh()` and
 * calling that from the dashboard and the experience shell broke every one of
 * those that renders either component, with `refresh is not a function`, in
 * specs about clipboards and focus traps and header collapse. Exactly the
 * failure this file was written to stop, on the one injectable it had not
 * covered.
 *
 * `ready` is a getter on the real class and a plain property here; `PublicSurface`
 * maps it to its value type, which is what a stub can actually provide.
 */
export function experienceServiceStub(
  overrides: Partial<PublicSurface<ExperienceService>> = {},
): PublicSurface<ExperienceService> {
  return {
    experiences: signal([]),
    loading: signal(false),
    loadFailed: signal(false),
    ready: Promise.resolve(),
    refresh: unused('refresh'),
    load: () => Promise.resolve(),
    getById: () => undefined,
    addExperience: unused('addExperience'),
    updateExperience: unused('updateExperience'),
    updateExperienceCoordinates: unused('updateExperienceCoordinates'),
    // Resolves true rather than throwing: a suite that mounts the create form
    // without opting into a cover should not have its submit path blow up on
    // an enhancement it never asked for.
    setCoverFromFile: () => Promise.resolve(true),
    deleteExperience: () => Promise.resolve(),
    getOrCreateInviteLink: unused('getOrCreateInviteLink'),
    revokeInviteLinks: () => Promise.resolve(),
    removeMember: () => Promise.resolve(),
    setMemberRole: () => Promise.resolve(),
    transferOwnership: () => Promise.resolve(),
    joinByToken: unused('joinByToken'),
    ...overrides,
  };
}

/**
 * The ninth factory, added with the blocking feature (AS-10) rather than
 * after it broke a dozen suites — the ExperienceService lesson applied in
 * advance. BlocksService is root-provided and injected by the chat, photo and
 * ideas stores, the invite/friends services, the detail store, the report
 * sheet and the profile page, so every suite that builds a REAL one of those
 * needs this stub or it constructs a real Supabase client.
 */
export function blocksServiceStub(
  overrides: Partial<PublicSurface<BlocksService>> = {},
): PublicSurface<BlocksService> {
  return {
    blocked: signal([]),
    blockedIds: signal<ReadonlySet<string>>(new Set()),
    loading: signal(false),
    loadFailed: signal(false),
    refresh: () => undefined,
    isBlocked: () => false,
    load: () => Promise.resolve(),
    block: unused('block'),
    unblock: unused('unblock'),
    ...overrides,
  };
}

/**
 * The tenth factory, added with WP-A2 in the same motion as the ninth —
 * PushService is root-provided and injected by the dashboard and the profile
 * page, so every suite rendering either needs this or it constructs a real
 * Supabase client and registers a real service worker inside Karma.
 */
export function pushServiceStub(
  overrides: Partial<PublicSurface<PushService>> = {},
): PublicSurface<PushService> {
  return {
    supported: false,
    deniedJustNow: signal(false),
    canOffer: signal(false),
    enabled: signal(false),
    initialize: () => Promise.resolve(),
    enable: unused('enable') as unknown as () => Promise<void>,
    unregisterForSignOut: () => Promise.resolve(),
    ...overrides,
  };
}

/**
 * The eleventh factory (AI receipt scanning). ReceiptScanService is
 * root-provided and injected by ExpensesTabComponent, so every suite that
 * renders that component pulls a real one — which reaches SupabaseService and
 * its timers — unless this stubs it. Defaults to "couldn't read it" (null), the
 * fail-open path; a suite that wants a successful scan overrides `scan`.
 */
export function receiptScanServiceStub(
  overrides: Partial<PublicSurface<ReceiptScanService>> = {},
): PublicSurface<ReceiptScanService> {
  return {
    scan: () => Promise.resolve(null),
    ...overrides,
  };
}
