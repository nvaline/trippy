/**
 * Rate limit for "re-read this store's data".
 *
 * The experience stores are provided at ExperienceDetailComponent level, so
 * they are constructed once per entry into the route and never again — which
 * meant nothing in the app re-read anything. Switching tabs issued zero network
 * requests, and a tab left open showed 38-minute-old balances with no
 * indication they were stale (F-113).
 *
 * Tab entry and regaining window visibility now trigger a re-read, and both can
 * fire in bursts — a tab flick, or an alt-tab. This gate is the thing that
 * keeps that from turning into a request storm.
 */
export const REFRESH_MIN_INTERVAL_MS = 2000;

export class RefreshGate {
  private lastAt = 0;

  constructor(
    private readonly load: () => void,
    private readonly minIntervalMs = REFRESH_MIN_INTERVAL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Record that a load just happened without performing one — for a store's
   * constructor, which fetches directly and would otherwise let the first
   * refresh (a tab entry milliseconds later) fetch the same rows again.
   */
  markLoaded(): void {
    this.lastAt = this.now();
  }

  /** Re-read, unless one happened within the window. */
  run(): void {
    const at = this.now();
    if (at - this.lastAt < this.minIntervalMs) {
      return;
    }

    this.lastAt = at;
    this.load();
  }
}
