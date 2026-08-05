import { countItemsOutsideRange } from './items-outside-range';

describe('countItemsOutsideRange', () => {
  const dates = ['2026-08-10', '2026-08-11', '2026-08-12'];

  it('counts nothing when every item falls inside the range', () => {
    expect(countItemsOutsideRange(dates, '2026-08-10', '2026-08-12')).toBe(0);
  });

  it('counts items before the start date', () => {
    expect(countItemsOutsideRange(dates, '2026-08-11', '2026-08-12')).toBe(1);
  });

  it('counts items after the end date', () => {
    expect(countItemsOutsideRange(dates, '2026-08-10', '2026-08-11')).toBe(1);
  });

  it('counts items on both sides of a narrowed range', () => {
    expect(countItemsOutsideRange(dates, '2026-08-11', '2026-08-11')).toBe(2);
  });

  it('treats the boundary days as inside the range', () => {
    // The day grid renders both endpoints, so an item on either is fine.
    expect(countItemsOutsideRange(['2026-08-10', '2026-08-12'], '2026-08-10', '2026-08-12')).toBe(0);
  });

  it('treats a missing end date as a one-day experience', () => {
    expect(countItemsOutsideRange(dates, '2026-08-10', '')).toBe(2);
  });

  it('reports nothing while the start date is empty mid-edit', () => {
    // Clearing the field is a transient state, not a reason to claim every
    // item is about to disappear.
    expect(countItemsOutsideRange(dates, '', '2026-08-12')).toBe(0);
  });

  it('counts nothing for an experience with no itinerary items', () => {
    expect(countItemsOutsideRange([], '2026-08-10', '2026-08-12')).toBe(0);
  });

  it('compares across a month boundary rather than by day number', () => {
    expect(countItemsOutsideRange(['2026-09-01'], '2026-08-10', '2026-08-31')).toBe(1);
    expect(countItemsOutsideRange(['2026-09-01'], '2026-08-10', '2026-09-02')).toBe(0);
  });
});
