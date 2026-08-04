/**
 * How many rows a single page of a growing list fetches.
 *
 * Chat and the photo timeline are both unbounded and both crossed PostgREST's
 * silent 1,000-row cap on a normal trip — chat fatally, because it fetched
 * oldest-first and so dropped the *newest* messages with no error (F-163). The
 * fix is the same shape for both: fetch the newest page, page older on demand.
 */
export const PAGE_SIZE = 50;

export interface Page<Row> {
  /** The window, newest-first — the order the query returns. */
  rows: Row[];
  /** Whether rows older than this window exist, without a count() round trip. */
  hasOlder: boolean;
}

/**
 * Runs a newest-first fetch bounded to one page and reports whether older rows
 * remain — by asking for one row *more* than the page and treating its presence
 * as the "there is more" signal, which is cheaper than a separate count.
 *
 * `run` is given the limit to apply and must return rows ordered
 * `created_at DESC`. Applying the older-than cursor (`.lt('created_at', …)`) is
 * the caller's job, since only the caller holds the typed query — and the
 * cursor must be the raw DB `created_at` string, never a value round-tripped
 * through `Date`, whose millisecond precision would skip or double-count a row
 * against Postgres's microseconds.
 */
export async function fetchPage<Row>(
  run: (limit: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<Page<Row> | null> {
  const { data, error } = await run(PAGE_SIZE + 1);
  if (error || !data) {
    return null;
  }
  const hasOlder = data.length > PAGE_SIZE;
  return { rows: hasOlder ? data.slice(0, PAGE_SIZE) : data, hasOlder };
}
