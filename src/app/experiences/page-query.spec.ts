import { PAGE_SIZE, fetchPage } from './page-query';

/**
 * fetchPage is the shared core of F-163's fix: it decides whether older rows
 * remain by over-fetching one row, and trims it back off. Both the chat and
 * timeline stores lean on this being exactly right — an off-by-one here shows
 * up as a "load more" button that never appears, or one that never goes away.
 */
describe('fetchPage', () => {
  function rows(n: number): { created_at: string }[] {
    return Array.from({ length: n }, (_, i) => ({ created_at: `t${i}` }));
  }

  it('asks for one row more than a page, to detect "there is more" without a count', async () => {
    let requested = 0;
    await fetchPage((limit) => {
      requested = limit;
      return Promise.resolve({ data: rows(limit), error: null });
    });
    expect(requested).toBe(PAGE_SIZE + 1);
  });

  it('reports hasOlder and trims the extra row when a full-plus-one page comes back', async () => {
    const page = await fetchPage(() => Promise.resolve({ data: rows(PAGE_SIZE + 1), error: null }));
    expect(page?.hasOlder).toBeTrue();
    expect(page?.rows.length).toBe(PAGE_SIZE);
  });

  it('reports no older rows when the page is not full', async () => {
    const page = await fetchPage(() => Promise.resolve({ data: rows(10), error: null }));
    expect(page?.hasOlder).toBeFalse();
    expect(page?.rows.length).toBe(10);
  });

  it('treats exactly PAGE_SIZE rows as the end — the boundary that decides the button', async () => {
    // Exactly a page and no more: the over-fetch would have returned PAGE_SIZE+1
    // if a further row existed, so PAGE_SIZE means this is the last page.
    const page = await fetchPage(() => Promise.resolve({ data: rows(PAGE_SIZE), error: null }));
    expect(page?.hasOlder).toBeFalse();
    expect(page?.rows.length).toBe(PAGE_SIZE);
  });

  it('returns null on error, so the caller can surface a failure rather than an empty list', async () => {
    expect(await fetchPage(() => Promise.resolve({ data: null, error: { message: 'boom' } }))).toBeNull();
  });

  it('preserves the fetched order — the query decides it, not this helper', async () => {
    const page = await fetchPage(() =>
      Promise.resolve({ data: [{ created_at: 'newest' }, { created_at: 'older' }], error: null }),
    );
    expect(page?.rows.map((r) => r.created_at)).toEqual(['newest', 'older']);
  });
});
