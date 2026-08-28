import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { describeRpcWriteError, describeWriteError, isStaleStateError } from '../../core/supabase-error';
import { ExperienceContext } from '../shell/experience-context';
import { RefreshGate } from '../shared/refresh-gate';
import { TravelPlan, TravelSeatClaim } from './travel-board';

/** What the add sheet submits. `id` present = editing an existing plan. */
export interface TravelPlanInput {
  id?: string;
  kind: 'flight' | 'driving';
  direction: 'arrival' | 'departure';
  date: string;
  flightNumber: string | null;
  airline: string | null;
  originCode: string | null;
  originTime: string | null;
  destCode: string | null;
  destTime: string | null;
  arrivePlace: string | null;
  seatsOffered: number | null;
  shared: boolean;
}

interface TravelPlanRow {
  id: string;
  user_id: string;
  kind: string;
  direction: string;
  travel_date: string;
  flight_number: string | null;
  airline: string | null;
  origin_code: string | null;
  origin_time: string | null;
  dest_code: string | null;
  dest_time: string | null;
  arrive_place: string | null;
  seats_offered: number | null;
  shared: boolean;
  travel_seat_claims: { id: string; user_id: string }[];
}

/** A "share your plans" reminder already sent — what disables the button. */
export interface TravelNudge {
  recipientId: string;
  travelDate: string;
}

// Claims ride along as an embed — one FK into travel_plans, so no
// constraint-name disambiguation needed (the F-086 cover lesson checked, not
// assumed), and the two datasets can never disagree about a fetch boundary.
const PLAN_SELECT =
  'id, user_id, kind, direction, travel_date, flight_number, airline, origin_code, origin_time, dest_code, dest_time, arrive_place, seats_offered, shared, travel_seat_claims (id, user_id)';

/**
 * Everyone's travel plans for this experience ("Getting there", 12a/12b).
 *
 * Shell-provided per experience, like every tab store. What arrives is
 * already privacy-filtered BY THE DATABASE: the select policy hides
 * `shared = false` plans from everyone but their owner, so this store never
 * has to remember who may see what — an unshared plan simply is not in the
 * rows for other members.
 *
 * No realtime binding, deliberately: the board re-reads through the gate like
 * every other tab (F-113), and adding a `postgres_changes` binding is an
 * F-286 publication decision nobody has made.
 */
@Injectable()
export class TravelPlansStore {
  private readonly supabase = inject(SupabaseService);
  private readonly authService = inject(AuthService);
  private readonly context = inject(ExperienceContext);

  readonly plans = signal<TravelPlan[]>([]);
  /** Riders per plan (PR C). Loaded with the plans, as one embed. */
  readonly claims = signal<TravelSeatClaim[]>([]);
  /** Nudges already sent, so the button can settle instead of guessing. */
  readonly nudges = signal<TravelNudge[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionError = signal<string | null>(null);
  readonly saving = signal(false);
  /** The plan whose seat is being claimed/released, or null. */
  readonly seatBusyPlanId = signal<string | null>(null);
  /** The member being nudged, or null. */
  readonly nudgingId = signal<string | null>(null);

  readonly myUserId = computed(() => this.authService.userId());

  /**
   * The loud/quiet contract (the expenses store's): `loading` means "fetching
   * with nothing trustworthy to show" — loud for the first-ever load and
   * after a failed one, quiet otherwise, so re-reads never unmount the board.
   */
  private everLoaded = false;

  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    if (this.context.experience) {
      void this.load();
      this.refreshGate.markLoaded();
    }
  }

  /** Called on page entry. Gated, so navigating back and forth is not a fetch storm. */
  refresh(): void {
    this.refreshGate.run();
  }

  async load(): Promise<void> {
    const experience = this.context.experience;
    if (!experience) {
      return;
    }

    if (!this.everLoaded || this.loadFailed()) {
      this.loading.set(true);
    }

    const [plansResult, nudgesResult] = await Promise.all([
      this.supabase.client
        .from('travel_plans')
        .select(PLAN_SELECT)
        .eq('experience_id', experience.id)
        .order('travel_date', { ascending: true }),
      this.supabase.client
        .from('travel_nudges')
        .select('recipient_id, travel_date')
        .eq('experience_id', experience.id),
    ]);

    this.loading.set(false);
    this.everLoaded = true;

    if (plansResult.error || !plansResult.data) {
      this.loadFailed.set(true);
      return;
    }

    this.loadFailed.set(false);
    // Cleared on a successful read (F-287) — a write's message from minutes
    // ago must not outlive the condition it described.
    this.actionError.set(null);
    const rows = plansResult.data as TravelPlanRow[];
    this.plans.set(rows.map((row) => this.toPlan(row)));
    this.claims.set(
      rows.flatMap((row) => (row.travel_seat_claims ?? []).map((c) => ({ id: c.id, planId: row.id, userId: c.user_id }))),
    );
    // Nudges failing is not a failed load — the board still stands; the
    // button just cannot prove "already nudged" and stays offered, and the
    // server's dedupe answers if it is pressed twice.
    if (!nudgesResult.error && nudgesResult.data) {
      this.nudges.set(
        nudgesResult.data.map((row: { recipient_id: string; travel_date: string }) => ({
          recipientId: row.recipient_id,
          travelDate: row.travel_date,
        })),
      );
    }
  }

  private toPlan(row: TravelPlanRow): TravelPlan {
    return {
      id: row.id,
      userId: row.user_id,
      kind: row.kind === 'driving' ? 'driving' : 'flight',
      direction: row.direction === 'departure' ? 'departure' : 'arrival',
      date: row.travel_date,
      flightNumber: row.flight_number,
      airline: row.airline,
      originCode: row.origin_code,
      // Postgres `time` comes back as "HH:MM:SS" — the itinerary's slice.
      originTime: row.origin_time ? row.origin_time.slice(0, 5) : null,
      destCode: row.dest_code,
      destTime: row.dest_time ? row.dest_time.slice(0, 5) : null,
      arrivePlace: row.arrive_place,
      seatsOffered: row.seats_offered,
      shared: row.shared,
    };
  }

  private async reconcile(error: unknown): Promise<void> {
    if (isStaleStateError(error)) {
      await this.load();
    }
  }

  /** Insert or update, then re-read — what the sheet's commit calls. */
  async savePlan(input: TravelPlanInput): Promise<boolean> {
    const experience = this.context.experience;
    const me = this.authService.userId();
    if (!experience || !me || this.saving()) {
      return false;
    }

    this.saving.set(true);
    this.actionError.set(null);

    const row = {
      experience_id: experience.id,
      user_id: me,
      kind: input.kind,
      direction: input.direction,
      travel_date: input.date,
      flight_number: input.flightNumber,
      airline: input.airline,
      origin_code: input.originCode,
      origin_time: input.originTime,
      dest_code: input.destCode,
      dest_time: input.destTime,
      arrive_place: input.arrivePlace,
      seats_offered: input.seatsOffered,
      shared: input.shared,
    };

    const { error } = input.id
      ? await this.supabase.client.from('travel_plans').update(row).eq('id', input.id)
      : await this.supabase.client.from('travel_plans').insert(row);

    this.saving.set(false);

    if (error) {
      // The house shape (F-287): re-read when the failure says our copy is
      // wrong, THEN set the message — load() clears actionError.
      await this.reconcile(error);
      this.actionError.set(describeWriteError(error, "Couldn't save your travel plan. Try again."));
      return false;
    }

    await this.load();
    return true;
  }

  async deletePlan(planId: string): Promise<boolean> {
    this.actionError.set(null);
    const { error } = await this.supabase.client.from('travel_plans').delete().eq('id', planId);
    if (error) {
      await this.reconcile(error);
      this.actionError.set(describeWriteError(error, "Couldn't remove that plan. Try again."));
      return false;
    }
    await this.load();
    return true;
  }

  // ---- seats and nudges (PR C) ---------------------------------------------
  //
  // All three go through RPCs — "not the driver", "seats remaining" and
  // "once per travel day" are cross-row rules no policy can express, and the
  // RPC is what notifies. Their P0001 refusals ('No seats left', 'Already
  // nudged today') are OUR OWN wording, surfaced verbatim through
  // describeRpcWriteError (F-155): the server already said exactly what
  // happened, and every refusal means our copy was stale, so re-read first.

  async claimSeat(planId: string): Promise<boolean> {
    if (this.seatBusyPlanId()) {
      return false;
    }
    this.seatBusyPlanId.set(planId);
    this.actionError.set(null);
    try {
      const { error } = await this.supabase.client.rpc('claim_travel_seat', { p_plan_id: planId });
      if (error) {
        await this.load();
        this.actionError.set(describeRpcWriteError(error, "Couldn't grab that seat. Try again."));
        return false;
      }
      await this.load();
      return true;
    } finally {
      this.seatBusyPlanId.set(null);
    }
  }

  async releaseSeat(planId: string): Promise<boolean> {
    if (this.seatBusyPlanId()) {
      return false;
    }
    this.seatBusyPlanId.set(planId);
    this.actionError.set(null);
    try {
      const { error } = await this.supabase.client.rpc('release_travel_seat', { p_plan_id: planId });
      if (error) {
        await this.load();
        this.actionError.set(describeRpcWriteError(error, "Couldn't release that seat. Try again."));
        return false;
      }
      await this.load();
      return true;
    } finally {
      this.seatBusyPlanId.set(null);
    }
  }

  async nudge(recipientId: string, travelDate: string): Promise<boolean> {
    const experience = this.context.experience;
    if (!experience || this.nudgingId()) {
      return false;
    }
    this.nudgingId.set(recipientId);
    this.actionError.set(null);
    try {
      const { error } = await this.supabase.client.rpc('nudge_travel_plans', {
        p_experience_id: experience.id,
        p_recipient_id: recipientId,
        p_travel_date: travelDate,
      });
      if (error) {
        await this.load();
        this.actionError.set(describeRpcWriteError(error, "Couldn't send the nudge. Try again."));
        return false;
      }
      await this.load();
      return true;
    } finally {
      this.nudgingId.set(null);
    }
  }
}
