/**
 * Maps over `items` with at most `limit` calls to `fn` in flight at once,
 * returning results in **input order** regardless of completion order.
 *
 * Exists because photo upload is a bulk operation by nature — "add the trip's
 * photos" is 50 files, not one — and a serial loop makes its duration scale
 * linearly with count: ~100 sequential round trips, ~2.5 minutes modelled
 * (F-167). Bounded rather than unbounded because each in-flight item holds a
 * decoded bitmap, and an unbounded `Promise.all` over 50 phone photos would
 * try to hold 50 of them at once.
 *
 * `fn` is expected to handle its own failures: a rejection here rejects the
 * whole map, which for an upload batch would discard the successes alongside
 * the failure. Callers that want partial success return a result value instead
 * of throwing.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }

  const results = new Array<R>(items.length);
  let next = 0;

  // Each worker pulls the next index until the queue is drained, so a slow
  // item delays only its own worker rather than a whole fixed-size batch.
  async function worker(): Promise<void> {
    for (;;) {
      const index = next++;
      if (index >= items.length) {
        return;
      }
      results[index] = await fn(items[index]!, index);
    }
  }

  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}
