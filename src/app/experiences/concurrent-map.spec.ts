import { mapWithConcurrency } from './concurrent-map';

describe('mapWithConcurrency', () => {
  /** A promise plus the handle to settle it, so a test controls completion order. */
  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('returns results in input order, not completion order', async () => {
    const gates = [deferred<string>(), deferred<string>(), deferred<string>()];

    const mapped = mapWithConcurrency([0, 1, 2], 3, (i) => gates[i]!.promise);

    // Settle backwards: the last item finishes first.
    gates[2]!.resolve('c');
    gates[1]!.resolve('b');
    gates[0]!.resolve('a');

    await expectAsync(mapped).toBeResolvedTo(['a', 'b', 'c']);
  });

  it('never runs more than `limit` at once', async () => {
    let running = 0;
    let peak = 0;

    await mapWithConcurrency(Array.from({ length: 20 }, (_, i) => i), 3, async (i) => {
      running++;
      peak = Math.max(peak, running);
      await Promise.resolve();
      await Promise.resolve();
      running--;
      return i;
    });

    expect(peak).toBe(3);
  });

  it('processes every item exactly once', async () => {
    const seen: number[] = [];

    const result = await mapWithConcurrency(Array.from({ length: 50 }, (_, i) => i), 4, async (i) => {
      seen.push(i);
      return i * 2;
    });

    expect(seen.length).toBe(50);
    expect(new Set(seen).size).toBe(50);
    expect(result[0]).toBe(0);
    expect(result[49]).toBe(98);
  });

  it('starts the next item as soon as a worker frees up, rather than in fixed batches', async () => {
    // With fixed batching, item 2 could not start until the whole first batch
    // finished. It should start the moment item 0 resolves.
    const gates = [deferred<number>(), deferred<number>(), deferred<number>()];
    const started: number[] = [];

    const mapped = mapWithConcurrency([0, 1, 2], 2, (i) => {
      started.push(i);
      return gates[i]!.promise;
    });

    expect(started).toEqual([0, 1]);

    gates[0]!.resolve(0);
    await Promise.resolve();
    await Promise.resolve();

    expect(started).toEqual([0, 1, 2]);

    gates[1]!.resolve(1);
    gates[2]!.resolve(2);
    await mapped;
  });

  it('handles an empty list without calling the mapper', async () => {
    let calls = 0;

    await expectAsync(
      mapWithConcurrency([], 4, async () => {
        calls++;
        return 1;
      }),
    ).toBeResolvedTo([]);
    expect(calls).toBe(0);
  });

  it('does not spawn more workers than there are items', async () => {
    let running = 0;
    let peak = 0;

    await mapWithConcurrency([1, 2], 10, async (i) => {
      running++;
      peak = Math.max(peak, running);
      await Promise.resolve();
      running--;
      return i;
    });

    expect(peak).toBeLessThanOrEqual(2);
  });

  it('treats a limit below one as one, rather than stalling forever', async () => {
    await expectAsync(mapWithConcurrency([1, 2, 3], 0, async (i) => i)).toBeResolvedTo([1, 2, 3]);
  });

  it('passes the index alongside the item', async () => {
    const pairs = await mapWithConcurrency(['a', 'b', 'c'], 2, async (item, index) => `${index}:${item}`);

    expect(pairs).toEqual(['0:a', '1:b', '2:c']);
  });
});
