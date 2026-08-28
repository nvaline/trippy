import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore, TravelPlanInput } from './travel-plans.store';
import {
  TravelDayChip,
  TravelPlan,
  boardOrder,
  boardTime,
  formatBoardTime,
  relativeToYou,
  seatsLeft,
  travelDayChips,
  unsharedMemberIds,
} from './travel-board';
import { ModalDirective } from '../../shared/modal.directive';
import { describeCountdown } from '../../calendar/calendar-months';
import { todayLocalIsoDate } from '../../dashboard/experience';

/**
 * "Getting there" (design 12a/12b): who arrives and leaves when.
 *
 * All derivation lives in travel-board.ts (pure, spec'd there); this
 * component owns chip selection, the add/edit sheet, the seat and nudge
 * actions (PR C — thin calls into the store's RPCs), and rendering.
 * Deliberately absent: live flight status (owner decision — no flight-data
 * provider chosen).
 */
@Component({
  selector: 'app-getting-there-tab',
  templateUrl: './getting-there-tab.component.html',
  imports: [FormsModule, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GettingThereTabComponent {
  protected readonly travel = inject(TravelPlansStore);
  protected readonly context = inject(ExperienceContext);

  protected readonly formatTime = formatBoardTime;

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.travel.refresh();

    // A chat travel card can hand this board a destination (openInvite's
    // precedent exactly): select the card's chip, and for "Add yours" open
    // the sheet on that day. Cleared via replaceState because history.state
    // survives a reload in some browsers, and a reload must not re-open a
    // sheet nobody just asked for.
    const state = history.state as {
      selectTravelChip?: { direction: 'arrival' | 'departure'; date: string };
      openTravelSheet?: { direction: 'arrival' | 'departure'; date: string };
    } | null;
    const target = state?.openTravelSheet ?? state?.selectTravelChip;
    if (target) {
      this.selectedChipKey.set(`${target.direction}:${target.date}`);
      if (state?.openTravelSheet) {
        this.openAdd(state.openTravelSheet);
      }
      history.replaceState({}, '');
    }
  }

  // ---- chips ---------------------------------------------------------------

  protected readonly chips = computed<TravelDayChip[]>(() => {
    const experience = this.context.experience;
    if (!experience) {
      return [];
    }
    return travelDayChips(experience.startDate, experience.endDate, this.travel.plans());
  });

  /**
   * Selection is a KEY, resolved against the live chip list: a chip can
   * disappear (the last plan on an extra travel day deleted), and a stale
   * index would then point at a different day than the one the user picked.
   * An unresolvable key falls back to the first chip.
   */
  private readonly selectedChipKey = signal<string | null>(null);

  protected readonly selectedChip = computed<TravelDayChip | null>(() => {
    const chips = this.chips();
    const key = this.selectedChipKey();
    return chips.find((chip) => `${chip.direction}:${chip.date}` === key) ?? chips[0] ?? null;
  });

  protected selectChip(chip: TravelDayChip): void {
    this.selectedChipKey.set(`${chip.direction}:${chip.date}`);
  }

  protected isSelected(chip: TravelDayChip): boolean {
    const selected = this.selectedChip();
    return !!selected && selected.direction === chip.direction && selected.date === chip.date;
  }

  protected chipLabel(chip: TravelDayChip): string {
    const day = new Date(chip.date + 'T00:00:00');
    const label = `${day.toLocaleDateString('en-US', { weekday: 'short' })} ${day.getDate()}`;
    return `${chip.direction === 'arrival' ? 'Arriving' : 'Leaving'} · ${label}`;
  }

  // ---- the board -----------------------------------------------------------

  protected readonly boardPlans = computed<TravelPlan[]>(() => {
    const chip = this.selectedChip();
    return chip ? boardOrder(this.travel.plans(), chip) : [];
  });

  protected readonly myPlan = computed<TravelPlan | null>(() => {
    const me = this.travel.myUserId();
    return this.boardPlans().find((plan) => plan.userId === me) ?? null;
  });

  protected readonly otherPlans = computed<TravelPlan[]>(() => {
    const me = this.travel.myUserId();
    return this.boardPlans().filter((plan) => plan.userId !== me);
  });

  /** The nudge row — everyone else with nothing shared for this chip. */
  protected readonly unsharedMembers = computed<{ id: string; name: string }[]>(() => {
    const chip = this.selectedChip();
    const experience = this.context.experience;
    const me = this.travel.myUserId();
    if (!chip || !experience) {
      return [];
    }
    const memberIds = experience.members.map((member) => member.id).filter((id) => id !== me);
    return unsharedMemberIds(memberIds, this.travel.plans(), chip).map((id) => ({
      id,
      name: this.context.resolveAuthor(id).displayName,
    }));
  });

  protected readonly unsharedNames = computed<string[]>(() => this.unsharedMembers().map((m) => m.name));

  // ---- seats and nudges (PR C) ---------------------------------------------

  /** Open seats, or null when the seat UI does not apply to this plan. */
  protected seatsLeftFor(plan: TravelPlan): number | null {
    return seatsLeft(plan, this.travel.claims());
  }

  protected myClaimOn(plan: TravelPlan): boolean {
    const me = this.travel.myUserId();
    return this.travel.claims().some((claim) => claim.planId === plan.id && claim.userId === me);
  }

  /** The riders' names for a plan's card — resolved at render (F-294). */
  protected riderNames(plan: TravelPlan): string[] {
    return this.travel
      .claims()
      .filter((claim) => claim.planId === plan.id)
      .map((claim) => this.context.resolveAuthor(claim.userId).displayName);
  }

  protected async grabSeat(plan: TravelPlan): Promise<void> {
    await this.travel.claimSeat(plan.id);
  }

  protected async releaseSeat(plan: TravelPlan): Promise<void> {
    await this.travel.releaseSeat(plan.id);
  }

  /**
   * Once per member per TRAVEL DAY, by anyone — the unique constraint's rule,
   * mirrored so the button settles as "Nudged" instead of collecting a
   * server refusal. The refusal path still works (a second device racing
   * this one gets 'Already nudged today' verbatim, F-155).
   */
  protected isNudged(memberId: string): boolean {
    const chip = this.selectedChip();
    return (
      !!chip &&
      this.travel.nudges().some((nudge) => nudge.recipientId === memberId && nudge.travelDate === chip.date)
    );
  }

  protected async nudgeMember(memberId: string): Promise<void> {
    const chip = this.selectedChip();
    if (!chip) {
      return;
    }
    await this.travel.nudge(memberId, chip.date);
  }

  protected relativeNote(plan: TravelPlan): string | null {
    const mine = this.myPlan();
    const chip = this.selectedChip();
    if (!mine || !chip) {
      return null;
    }
    return relativeToYou(mine, plan, chip.direction);
  }

  protected planTime(plan: TravelPlan): string | null {
    const chip = this.selectedChip();
    const time = chip ? boardTime(plan, chip.direction) : null;
    return time ? formatBoardTime(time) : null;
  }

  /** "lands in 3 days" — the calendar's countdown wording, reused. */
  protected readonly myCountdown = computed<string | null>(() => {
    const plan = this.myPlan();
    if (!plan || plan.kind !== 'flight') {
      return null;
    }
    // describeCountdown takes an Experience; a one-day pseudo-trip on the
    // flight's date reuses its wording ("Starts today" / "In 3 days") and the
    // caption recasts it around the flight's own verb.
    const countdown = describeCountdown(
      { startDate: plan.date, endDate: plan.date } as Parameters<typeof describeCountdown>[0],
      todayLocalIsoDate(),
    );
    if (!countdown) {
      return null;
    }
    const verb = plan.direction === 'arrival' ? 'lands' : 'takes off';
    if (countdown === 'Starts today' || countdown === 'Happening now') {
      return `${verb} today`;
    }
    if (countdown === 'Starts tomorrow') {
      return `${verb} tomorrow`;
    }
    return `${verb} ${countdown.replace(/^In /, 'in ')}`;
  });

  /**
   * The FAB hides once every chip's day carries a plan of mine — editing goes
   * through the pinned card then, and an "Add" button with nothing addable is
   * a dead affordance (F-106).
   */
  protected readonly fabVisible = computed(() => {
    const me = this.travel.myUserId();
    const plans = this.travel.plans();
    return this.chips().some(
      (chip) =>
        !plans.some(
          (plan) => plan.userId === me && plan.direction === chip.direction && plan.date === chip.date,
        ),
    );
  });

  // ---- the add/edit sheet (12b, manual entry) ------------------------------

  protected readonly sheetOpen = signal(false);
  /** Editing this plan, or null for a new one. */
  protected readonly editingPlanId = signal<string | null>(null);
  protected readonly confirmingRemove = signal(false);
  protected readonly discarding = signal(false);

  protected kind: 'flight' | 'driving' = 'flight';
  /**
   * The direction this sheet writes, fixed at OPEN time — from the chip, a
   * chat card's preset, or the edited plan. Reading the chip at submit was
   * PR A's shape, and it was subtly wrong: a background refresh can reshape
   * the chip list mid-edit, and a sheet opened from a chat card may target a
   * chip that does not exist yet.
   */
  private sheetDirection: 'arrival' | 'departure' = 'arrival';
  protected flightNumber = '';
  protected airline = '';
  protected date = '';
  protected originCode = '';
  protected originTime = '';
  protected destCode = '';
  protected destTime = '';
  protected arrivePlace = '';
  /** Seats to offer on a drive, as the select's string — '' means none. */
  protected seatsOffered = '';
  protected shareWithGroup = true;
  protected readonly formError = signal<string | null>(null);

  /** What the sheet was seeded with, for the discard guard. */
  private seededSnapshot = '';

  private snapshot(): string {
    return [
      this.kind,
      this.flightNumber,
      this.airline,
      this.date,
      this.originCode,
      this.originTime,
      this.destCode,
      this.destTime,
      this.arrivePlace,
      this.seatsOffered,
      this.shareWithGroup,
    ].join('|');
  }

  protected openAdd(preset?: { direction: 'arrival' | 'departure'; date: string }): void {
    const chip = this.selectedChip();
    this.editingPlanId.set(null);
    this.kind = 'flight';
    this.sheetDirection = preset?.direction ?? chip?.direction ?? 'arrival';
    this.flightNumber = '';
    this.airline = '';
    this.date = preset?.date ?? chip?.date ?? this.context.experience?.startDate ?? '';
    this.originCode = '';
    this.originTime = '';
    this.destCode = '';
    this.destTime = '';
    this.arrivePlace = '';
    this.seatsOffered = '';
    this.shareWithGroup = true;
    this.formError.set(null);
    this.travel.actionError.set(null);
    this.confirmingRemove.set(false);
    this.discarding.set(false);
    this.seededSnapshot = this.snapshot();
    this.sheetOpen.set(true);
  }

  protected openEdit(plan: TravelPlan): void {
    this.editingPlanId.set(plan.id);
    this.kind = plan.kind;
    this.sheetDirection = plan.direction;
    this.flightNumber = plan.flightNumber ?? '';
    this.airline = plan.airline ?? '';
    this.date = plan.date;
    this.originCode = plan.originCode ?? '';
    this.originTime = plan.originTime ?? '';
    this.destCode = plan.destCode ?? '';
    this.destTime = plan.destTime ?? '';
    this.arrivePlace = plan.arrivePlace ?? '';
    this.seatsOffered = plan.seatsOffered ? String(plan.seatsOffered) : '';
    this.shareWithGroup = plan.shared;
    this.formError.set(null);
    this.travel.actionError.set(null);
    this.confirmingRemove.set(false);
    this.discarding.set(false);
    this.seededSnapshot = this.snapshot();
    this.sheetOpen.set(true);
  }

  /**
   * Every dismissal route lands here (✕, backdrop, Escape) — the 1g rule: a
   * guard reachable around is not a guard. An in-sheet step, never a second
   * modal.
   */
  protected closeSheet(): void {
    if (this.snapshot() !== this.seededSnapshot) {
      this.discarding.set(true);
      return;
    }
    this.sheetOpen.set(false);
  }

  protected keepEditing(): void {
    this.discarding.set(false);
  }

  protected discardAndClose(): void {
    this.discarding.set(false);
    this.sheetOpen.set(false);
  }

  /** "Add flight · UA 1482" — the commit summarizes what it will do. */
  protected commitLabel(): string {
    const verb = this.editingPlanId() ? 'Save' : 'Add';
    const noun = this.kind === 'flight' ? 'flight' : 'drive';
    const detail = this.kind === 'flight' && this.flightNumber.trim() ? ` · ${this.flightNumber.trim().toUpperCase()}` : '';
    return `${verb} ${noun}${detail}`;
  }

  async submitSheet(): Promise<void> {
    const direction = this.sheetDirection;

    if (!this.date) {
      this.formError.set('Pick the travel day.');
      return;
    }
    if (this.kind === 'flight') {
      if (!this.originCode.trim() || !this.destCode.trim()) {
        this.formError.set('Enter the origin and destination airports.');
        return;
      }
      if (!this.originTime || !this.destTime) {
        this.formError.set('Enter the takeoff and landing times.');
        return;
      }
    } else if (!this.destTime) {
      this.formError.set('Give an arrival estimate.');
      return;
    }

    this.formError.set(null);
    const input: TravelPlanInput = {
      id: this.editingPlanId() ?? undefined,
      kind: this.kind,
      direction,
      date: this.date,
      flightNumber: this.kind === 'flight' ? this.flightNumber.trim().toUpperCase() || null : null,
      airline: this.kind === 'flight' ? this.airline.trim() || null : null,
      originCode: this.kind === 'flight' ? this.originCode.trim().toUpperCase() : null,
      originTime: this.kind === 'flight' ? this.originTime : null,
      destCode: this.kind === 'flight' ? this.destCode.trim().toUpperCase() : null,
      destTime: this.destTime || null,
      arrivePlace: this.kind === 'driving' ? this.arrivePlace.trim() || null : null,
      // Driving only — travel_plans_seats_driving_only; '' means none offered.
      seatsOffered: this.kind === 'driving' && this.seatsOffered ? Number(this.seatsOffered) : null,
      shared: this.shareWithGroup,
    };

    if (await this.travel.savePlan(input)) {
      this.sheetOpen.set(false);
    }
  }

  protected startRemove(): void {
    this.confirmingRemove.set(true);
  }

  protected cancelRemove(): void {
    this.confirmingRemove.set(false);
  }

  async removePlan(): Promise<void> {
    const id = this.editingPlanId();
    if (!id) {
      return;
    }
    if (await this.travel.deletePlan(id)) {
      this.sheetOpen.set(false);
    }
  }
}
