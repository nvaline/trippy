import { FormBuilder } from '@angular/forms';
import { dateRangeValidator } from './date-range-validator';

describe('dateRangeValidator', () => {
  const fb = new FormBuilder();
  const group = (startDate: string, endDate: string) =>
    fb.nonNullable.group({ startDate: [startDate], endDate: [endDate] }, { validators: dateRangeValidator });

  it('rejects an end date before the start date', () => {
    expect(group('2026-08-10', '2026-08-09').errors).toEqual({ dateRange: true });
  });

  it('accepts an end date after the start date', () => {
    expect(group('2026-08-10', '2026-08-12').errors).toBeNull();
  });

  it('accepts a single-day experience, where the dates are equal', () => {
    expect(group('2026-08-10', '2026-08-10').errors).toBeNull();
  });

  it('accepts a missing end date — both forms substitute the start date on submit', () => {
    expect(group('2026-08-10', '').errors).toBeNull();
  });

  it('accepts a missing start date, leaving that to the required validator', () => {
    // Reporting a range error for a field the user hasn't reached yet would
    // put two messages on screen for one empty box.
    expect(group('', '2026-08-10').errors).toBeNull();
  });

  it('compares dates as strings across a month boundary', () => {
    // ISO 'YYYY-MM-DD' sorts chronologically, which is why no Date parsing is
    // needed here — but only because the field type guarantees that shape.
    expect(group('2026-09-01', '2026-08-31').errors).toEqual({ dateRange: true });
    expect(group('2026-08-31', '2026-09-01').errors).toBeNull();
  });
});
