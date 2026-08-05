import { AbstractControl, ValidationErrors } from '@angular/forms';

/**
 * Rejects a form group whose endDate falls before its startDate.
 *
 * Shared by the create and edit forms rather than copied into each: they
 * validate the same two fields against the same rule, and update_experience
 * enforces it server-side regardless. String comparison is chronologically
 * correct here because both controls hold ISO 'YYYY-MM-DD' values from
 * `<input type="date">`.
 *
 * An absent endDate is valid — both forms treat "no end date" as a one-day
 * experience and substitute the start date on submit.
 */
export function dateRangeValidator(group: AbstractControl): ValidationErrors | null {
  const start = group.get('startDate')?.value;
  const end = group.get('endDate')?.value;
  return start && end && end < start ? { dateRange: true } : null;
}
