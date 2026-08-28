/**
 * How many of these item dates fall outside an experience's start..end range.
 *
 * Drives the edit form's warning (F-142). The itinerary day grid is generated
 * from start_date..end_date by `experienceDays`, so an item on a day the range
 * no longer covers simply stops being rendered — it is not deleted, and
 * widening the range brings it back. Narrowing a trip is a legitimate edit, so
 * this warns rather than blocks; without it, items would disappear from the
 * itinerary with nothing on screen explaining why.
 *
 * All three arguments are ISO 'YYYY-MM-DD' wall-calendar dates, which compare
 * correctly as strings — the same assumption `sortByStartDate` and the
 * itinerary's day lookup already make.
 *
 * An empty startDate means the user has cleared the field mid-edit; there is no
 * range to be outside of yet, so nothing is reported.
 */
export function countItemsOutsideRange(itemDates: readonly string[], startDate: string, endDate: string): number {
  if (!startDate) {
    return 0;
  }

  // An absent end date means a one-day experience, matching how both the
  // create and edit forms substitute the start date on submit.
  const last = endDate || startDate;
  return itemDates.filter((date) => date < startDate || date > last).length;
}
