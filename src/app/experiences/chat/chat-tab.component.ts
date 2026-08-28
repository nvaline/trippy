import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatMessage, ItineraryItem, formatDayHeader, formatTime } from '../../dashboard/experience';
import { chatRows } from './chat-grouping';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { ReportSheetComponent } from '../../shared/report-sheet.component';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { TravelPlan, boardTime, formatBoardTime, travelEventDetail } from '../travel/travel-board';
import { ModalDirective } from '../../shared/modal.directive';
import { LongPressDirective } from '../../shared/long-press.directive';
import { PointerService } from '../../core/pointer.service';
import { REACTION_EMOJI, ReactionEmoji } from '../../core/db-enums';
import { totalReactions } from '../photo/reaction-summary';

@Component({
  selector: 'app-chat-tab',
  templateUrl: './chat-tab.component.html',
  imports: [FormsModule, DatePipe, ModalDirective, ReportSheetComponent, LongPressDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block h-full min-h-0' },
})
export class ChatTabComponent {
  protected readonly chat = inject(ExperienceChatStore);
  /**
   * Touch-primary devices get the long-press; pointer devices keep the "×".
   *
   * Read once here and used for BOTH decisions, so there is no state with
   * neither (nothing can delete) or both (a gesture and a button competing for
   * the same bubble).
   */
  protected readonly coarsePointer = inject(PointerService).coarse;
  protected readonly context = inject(ExperienceContext);
  protected readonly itinerary = inject(ItineraryStore);
  protected readonly photos = inject(TimelinePhotoStore);
  protected readonly travelPlans = inject(TravelPlansStore);
  protected readonly REACTION_EMOJI = REACTION_EMOJI;
  protected readonly dayHeader = formatDayHeader;
  protected readonly time = formatTime;

  /** F-271: which message the report sheet is open for. */
  protected readonly reportingMessageId = signal<string | null>(null);
  /** F-146: which message the delete confirmation is open for. */
  protected readonly confirmingDeleteId = signal<string | null>(null);
  /** Which message's reaction picker is open. */
  protected readonly reactingToId = signal<string | null>(null);
  // Only for selectItineraryItem below. The component mediates the chat ->
  // itinerary click-through so neither store has to know the other exists.
  private readonly itineraryStore = inject(ItineraryStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  // A signal, not a plain field: it is assigned after an await when a failed
  // send restores the text, and nothing would schedule change detection for a
  // plain field under zoneless.
  protected readonly draft = signal('');

  // The id, not the member (F-294): this is the "second signal" a store-level
  // fix could not reach — the template resolves it fresh on every read.
  protected readonly removedEventInfo = signal<{ deletedById: string | null; deletedAt: Date } | null>(null);

  /**
   * The message list as rendered: day separators, and per-message flags for
   * where a run of messages starts and ends (F-102). See `chat-grouping.ts` —
   * the arithmetic lives there so it can be tested without a fixture.
   */
  protected readonly rows = computed(() => chatRows(this.chat.messages()));

  private readonly messageList = viewChild<ElementRef<HTMLDivElement>>('messageList');
  private readonly injector = inject(Injector);

  /**
   * How close to the bottom counts as "reading the end of the thread". A live
   * message follows for someone there, and doesn't yank someone who has
   * deliberately scrolled up into history.
   */
  private static readonly PINNED_TO_BOTTOM_PX = 50;
  /** How close to the top counts as "at the start of the conversation". */
  private static readonly PINNED_TO_TOP_PX = 20;

  // ---- event cards (widened key: any message with an itineraryItemId, not
  // just author-less system rows — see shareItineraryItem()) --------------
  //
  // Resolved lazily, keyed by item id, from ItineraryStore.resolveItemForCard
  // — a modal-free fetch that never pops the item-detail modal open behind
  // this tab. Until a card's item resolves, the row falls back to rendering
  // its own message.text (the system-generated summary, or the share
  // placeholder), so there is no loading skeleton to design.
  protected readonly resolvedItems = signal<ReadonlyMap<string, ItineraryItem>>(new Map());
  protected readonly joiningItemId = signal<string | null>(null);
  protected readonly joinError = signal<string | null>(null);

  constructor() {
    // Messages load oldest-first into a container that starts at scrollTop 0,
    // so without this the tab opens on the first message the experience ever
    // received. afterNextRender rather than an effect: the list has to exist.
    afterNextRender(() => this.scrollToBottom());

    effect(() => {
      // Depend on the message list so this re-runs when one arrives — from the
      // composer or from the realtime channel.
      this.chat.messages();

      const element = this.messageList()?.nativeElement;
      if (!element || !this.isPinnedToBottom(element)) {
        return;
      }

      // The new message isn't in the DOM yet when the effect runs; wait for the
      // render that this signal read is about to trigger.
      afterNextRender(() => this.scrollToBottom(), { injector: this.injector });
    });

    // Resolves every event-card row's item as it appears. Reads rows() so a
    // newly-arrived shared-event or itinerary-announcement message is picked
    // up the same way an older one already in the map is skipped.
    effect(() => {
      const ids: string[] = [];
      for (const row of this.rows()) {
        if (row.kind === 'message' && row.message.itineraryItemId) {
          ids.push(row.message.itineraryItemId);
        }
      }
      const known = this.resolvedItems();
      const missing = [...new Set(ids)].filter((id) => !known.has(id));
      if (missing.length === 0) {
        return;
      }
      void this.resolveEventCards(missing);
    });

    // A travel card whose plan the store hasn't seen yet — its system line
    // just arrived over realtime, and TravelPlansStore has no realtime binding
    // by design (F-286) — gets ONE refresh attempt per plan id. The attempted
    // set is what makes a DELETED plan's card settle on its text fallback
    // instead of asking again on every signal change.
    effect(() => {
      const plans = this.travelPlanById();
      let anyNew = false;
      for (const row of this.rows()) {
        if (
          row.kind === 'message' &&
          row.message.travelPlanId &&
          !plans.has(row.message.travelPlanId) &&
          !this.attemptedTravelRefresh.has(row.message.travelPlanId)
        ) {
          this.attemptedTravelRefresh.add(row.message.travelPlanId);
          anyNew = true;
        }
      }
      if (anyNew) {
        this.travelPlans.refresh();
      }
    });

    this.setUpKeyboardDocking();
  }

  private async resolveEventCards(ids: string[]): Promise<void> {
    const resolved = await Promise.all(ids.map((id) => this.itinerary.resolveItemForCard(id)));
    this.resolvedItems.update((current) => {
      const next = new Map(current);
      resolved.forEach((item, i) => {
        if (item) {
          next.set(ids[i], item);
        }
      });
      return next;
    });
  }

  protected async joinEventCard(itemId: string): Promise<void> {
    if (this.joiningItemId()) {
      return;
    }
    this.joinError.set(null);
    this.joiningItemId.set(itemId);
    try {
      const outcome = await this.itinerary.joinItemById(itemId);
      // 'conflict' needs nothing further here: joinItemById already set the
      // store's pendingConflict, and the shell renders that dialog regardless
      // of which tab triggered it. 'joined' needs nothing either — the card
      // reads hasJoined() off the resolved item, which the join just changed.
      if (outcome === 'error') {
        this.joinError.set("Couldn't join that event. Try again.");
      }
    } finally {
      this.joiningItemId.set(null);
    }
  }

  protected eventCardMeta(item: ItineraryItem): string {
    const owner = this.context.resolveAuthor(item.ownerId).displayName;
    return `${owner} added · ${formatDayHeader(item.date)} · ${formatTime(item.startTime)} – ${formatTime(item.endTime)}`;
  }

  // ---- travel cards (PR B: the system line's claim made tappable) ----------
  //
  // Resolved from TravelPlansStore, which the shell already provides — no
  // per-card fetch. Resolution failing is MEANINGFUL, not an error state: the
  // plan was removed, or its owner unshared it (the select policy then hides
  // it from everyone else), and in both cases the row falls back to its own
  // text — the system line, which still reads true.
  private readonly travelPlanById = computed(
    () => new Map(this.travelPlans.plans().map((plan) => [plan.id, plan])),
  );

  protected travelPlanFor(planId: string): TravelPlan | undefined {
    return this.travelPlanById().get(planId);
  }

  /** One refresh attempt per unresolved plan id, so a deleted plan's card cannot poll forever. */
  private readonly attemptedTravelRefresh = new Set<string>();

  protected travelCardTitle(plan: TravelPlan): string {
    const name = this.isMe({ id: plan.userId }) ? 'Your' : `${this.context.resolveAuthor(plan.userId).displayName}'s`;
    return plan.kind === 'flight' ? `${name} flight` : `${name} drive`;
  }

  protected travelCardMeta(plan: TravelPlan): string {
    const parts: string[] = [];
    const detail = travelEventDetail(plan);
    if (detail) {
      parts.push(detail);
    }
    const moment = boardTime(plan, plan.direction);
    if (moment) {
      const verb =
        plan.direction === 'arrival' ? (plan.kind === 'flight' ? 'lands' : 'arrives') : plan.kind === 'flight' ? 'takes off' : 'leaves';
      parts.push(`${verb} ${formatBoardTime(moment)}`);
    }
    parts.push(formatDayHeader(plan.date));
    return parts.join(' · ');
  }

  /** Whether I already have a plan for this direction+day — the unique key's client mirror (F-106). */
  private myPlanCovers(direction: TravelPlan['direction'], date: string): boolean {
    const me = this.travelPlans.myUserId();
    return this.travelPlans.plans().some((p) => p.userId === me && p.direction === direction && p.date === date);
  }

  /** "I'm on this flight too" — a flight that isn't mine, on a day I haven't covered. */
  protected canCopyFlight(plan: TravelPlan): boolean {
    return (
      plan.kind === 'flight' &&
      plan.userId !== this.travelPlans.myUserId() &&
      !this.myPlanCovers(plan.direction, plan.date)
    );
  }

  /** "Add yours" — any plan that isn't mine, on a day I haven't covered. */
  protected canAddMine(plan: TravelPlan): boolean {
    return plan.userId !== this.travelPlans.myUserId() && !this.myPlanCovers(plan.direction, plan.date);
  }

  protected readonly copyingPlanId = signal<string | null>(null);

  /** Copies the card's flight as my own plan, shared — one tap, no sheet. */
  protected async copyFlight(plan: TravelPlan): Promise<void> {
    if (this.copyingPlanId()) {
      return;
    }
    this.copyingPlanId.set(plan.id);
    try {
      await this.travelPlans.savePlan({
        kind: 'flight',
        direction: plan.direction,
        date: plan.date,
        flightNumber: plan.flightNumber,
        airline: plan.airline,
        originCode: plan.originCode,
        originTime: plan.originTime,
        destCode: plan.destCode,
        destTime: plan.destTime,
        arrivePlace: null,
        seatsOffered: null,
        shared: true,
      });
      // A refusal surfaces through the store's actionError, rendered below the
      // thread; success re-reads plans, which flips this card's footer to the
      // covered state by itself.
    } finally {
      this.copyingPlanId.set(null);
    }
  }

  /** Opens the Getting-there board with the add sheet pre-set to this card's day. */
  protected addMineFromCard(plan: TravelPlan): void {
    this.router.navigate(['../getting-there'], {
      relativeTo: this.route,
      state: { openTravelSheet: { direction: plan.direction, date: plan.date } },
    });
  }

  /** A card body tap lands on the board with the card's chip selected. */
  protected openTravelBoard(plan: TravelPlan): void {
    this.router.navigate(['../getting-there'], {
      relativeTo: this.route,
      state: { selectTravelChip: { direction: plan.direction, date: plan.date } },
    });
  }

  // ---- reactions -----------------------------------------------------------

  protected reactionTallies(messageId: string) {
    return this.chat.reactionsFor(messageId);
  }

  protected hasReactions(messageId: string): boolean {
    return totalReactions(this.chat.reactionsFor(messageId)) > 0;
  }

  protected async toggleReaction(messageId: string, emoji: ReactionEmoji): Promise<void> {
    await this.chat.toggleReaction(messageId, emoji);
  }

  // ---- composer "+" menu: photo upload, share an event ---------------------

  protected readonly attachMenuOpen = signal(false);
  protected readonly shareEventPickerOpen = signal(false);
  protected readonly sharingEventId = signal<string | null>(null);

  protected openAttachMenu(): void {
    this.attachMenuOpen.set(true);
  }

  protected closeAttachMenu(): void {
    this.attachMenuOpen.set(false);
  }

  protected openShareEventPicker(): void {
    this.attachMenuOpen.set(false);
    this.shareEventPickerOpen.set(true);
  }

  protected closeShareEventPicker(): void {
    this.shareEventPickerOpen.set(false);
  }

  protected async onPhotosSelected(event: Event): Promise<void> {
    this.attachMenuOpen.set(false);
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (files.length === 0) {
      return;
    }

    await this.photos.uploadPhotos(files);

    // Only a clean, fully-successful batch gets an announcement. A partial or
    // failed batch reports through Timeline's own error surface, which
    // already tells the truth about what landed — posting a guessed count
    // into chat here would risk being wrong about it.
    if (!this.photos.photoError()) {
      const label = files.length === 1 ? '1 photo' : `${files.length} photos`;
      await this.chat.sendMessage(`📷 Shared ${label}`);
    }
  }

  protected hasAnyItineraryItems(): boolean {
    return this.itinerary.itineraryDays().some((day) => day.items.length > 0);
  }

  protected async shareEvent(item: ItineraryItem): Promise<void> {
    if (this.sharingEventId()) {
      return;
    }
    this.sharingEventId.set(item.id);
    try {
      const shared = await this.chat.shareItineraryItem(item.id, item.title);
      if (shared) {
        this.closeShareEventPicker();
      }
    } finally {
      this.sharingEventId.set(null);
    }
  }

  // ---- keyboard docking (design 11b) ----------------------------------------
  //
  // `composerFocused` lives on ExperienceChatStore (already shell-scoped, so
  // the shell's bottom nav can read the same signal this sets) rather than a
  // new service. The visualViewport listener is owned here, active only
  // while this tab is mounted: on iOS Safari the layout viewport does not
  // shrink under an open keyboard the way the visual one does, so a plain
  // `bottom: 0` on the composer would sit it behind the keyboard — this
  // listener measures the real gap and exposes it as a CSS custom property
  // the composer wrapper's inline style reads.
  protected readonly keyboardInsetPx = signal(0);

  protected onComposerFocus(): void {
    this.chat.composerFocused.set(true);
  }

  protected onComposerBlur(): void {
    this.chat.composerFocused.set(false);
    this.keyboardInsetPx.set(0);
  }

  private setUpKeyboardDocking(): void {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    const measure = () => {
      if (!this.chat.composerFocused()) {
        this.keyboardInsetPx.set(0);
        return;
      }
      const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      this.keyboardInsetPx.set(inset);
    };

    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    inject(DestroyRef).onDestroy(() => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
      // The store outlives this tab (provided at the shell), so leaving this
      // true after navigating away would strand the nav hidden on every
      // other tab.
      this.chat.composerFocused.set(false);
    });
  }

  // ---- locked-room note: shown only at the true start of history -----------

  protected readonly scrolledToTop = signal(true);

  protected onScroll(event: Event): void {
    const element = event.target as HTMLElement;
    this.scrolledToTop.set(element.scrollTop <= ChatTabComponent.PINNED_TO_TOP_PX);
  }

  protected readonly showLockedRoomNote = computed(() => this.scrolledToTop() && !this.chat.hasOlder());

  private isPinnedToBottom(element: HTMLElement): boolean {
    return (
      element.scrollHeight - element.scrollTop - element.clientHeight < ChatTabComponent.PINNED_TO_BOTTOM_PX
    );
  }

  private scrollToBottom(): void {
    const element = this.messageList()?.nativeElement;
    if (element) {
      element.scrollTop = element.scrollHeight;
    }
  }

  /**
   * Pages older messages in while holding the reading position.
   *
   * Prepending grows the list *above* the viewport, so without compensation the
   * content the user was reading jumps down by the height of what arrived. The
   * auto-scroll effect leaves it alone (the user is scrolled up, not pinned to
   * the bottom), so this is the only thing moving scrollTop: capture the height
   * before, and after the new rows render, add the difference back.
   */
  protected async loadOlder(): Promise<void> {
    const before = this.messageList()?.nativeElement.scrollHeight ?? 0;
    await this.chat.loadOlderMessages();
    afterNextRender(
      () => {
        const element = this.messageList()?.nativeElement;
        if (element) {
          element.scrollTop += element.scrollHeight - before;
        }
      },
      { injector: this.injector },
    );
  }

  /**
   * Whether this viewer may delete this message (F-146).
   *
   * Three conditions, and the server enforces all three independently in
   * `delete_chat_message` — this only decides whether to *offer* the control,
   * because an affordance that fails on click is worse than an absent one.
   *
   *   * Not already deleted. A tombstone has nothing left to remove.
   *   * Not a system message. `author === null` marks one: they are the
   *     itinerary's own record rather than anyone's speech, and they tombstone
   *     themselves when their item goes.
   *   * Yours, or you are an organiser. The second is what gives F-271's report
   *     flow a remedy — before it, the organiser was told a message had been
   *     reported and could do nothing about it. Reads the ROLE (owner or
   *     admin), matching the server since F-144 migrated the RPC's gate from
   *     `created_by` to `is_experience_admin` — chat now moderates like the
   *     other three content kinds.
   */
  protected canDelete(message: ChatMessage): boolean {
    if (message.text === null || !message.authorId) {
      return false;
    }
    return this.isMe({ id: message.authorId }) || this.context.isOrganiser();
  }

  protected async deleteMessage(messageId: string): Promise<void> {
    this.confirmingDeleteId.set(null);
    await this.chat.deleteMessage(messageId);
  }

  protected isMe(member: { id: string }): boolean {
    return this.context.isMe(member);
  }

  protected openItineraryItem(message: ChatMessage) {
    if (message.itineraryItemDeletedAt) {
      this.removedEventInfo.set({ deletedById: message.itineraryItemDeletedById, deletedAt: message.itineraryItemDeletedAt });
      return;
    }
    if (!message.itineraryItemId) {
      return;
    }

    this.itineraryStore.selectItineraryItem(message.itineraryItemId);
    this.router.navigate(['../itinerary'], { relativeTo: this.route });
  }

  protected closeRemovedEventInfo() {
    this.removedEventInfo.set(null);
  }

  async sendMessage(): Promise<void> {
    const text = this.draft();
    this.draft.set('');

    const sent = await this.chat.sendMessage(text);
    if (!sent) {
      this.draft.set(text);
    }
  }
}
