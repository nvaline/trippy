import { REFRESH_MIN_INTERVAL_MS, RefreshGate } from './refresh-gate';

describe('RefreshGate', () => {
  let clock: number;
  let loads: number;
  let gate: RefreshGate;

  beforeEach(() => {
    clock = 1_000_000;
    loads = 0;
    gate = new RefreshGate(() => loads++, REFRESH_MIN_INTERVAL_MS, () => clock);
  });

  it('loads on the first run', () => {
    gate.run();
    expect(loads).toBe(1);
  });

  it('collapses a burst into one load', () => {
    // A tab flick: Ideas -> Expenses -> Ideas in under a second.
    gate.run();
    gate.run();
    gate.run();
    expect(loads).toBe(1);
  });

  it('loads again once the window has passed', () => {
    gate.run();
    clock += REFRESH_MIN_INTERVAL_MS;
    gate.run();
    expect(loads).toBe(2);
  });

  it('does not load one millisecond early', () => {
    gate.run();
    clock += REFRESH_MIN_INTERVAL_MS - 1;
    gate.run();
    expect(loads).toBe(1);
  });

  it('markLoaded suppresses the next run without loading itself', () => {
    // The constructor case: the store already fetched, and the tab component
    // constructed milliseconds later must not fetch the same rows again.
    gate.markLoaded();
    expect(loads).toBe(0);

    gate.run();
    expect(loads).toBe(0);

    clock += REFRESH_MIN_INTERVAL_MS;
    gate.run();
    expect(loads).toBe(1);
  });

  it('measures the window from the last load, not the last attempt', () => {
    // A suppressed attempt must not extend the window — otherwise a tab flicked
    // every 1.9s would never refresh at all.
    gate.run();
    clock += 1500;
    gate.run();
    expect(loads).toBe(1);

    clock += 600;
    gate.run();
    expect(loads).toBe(2);
  });
});
