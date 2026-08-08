import { AbstractControl, ValidationErrors } from '@angular/forms';

/**
 * Rejects a value that is empty *once trimmed*.
 *
 * `Validators.required` only rejects `''`, `null` and `undefined` — a string of
 * spaces satisfies it. Every display-name field then trimmed on submit and sent
 * `''`, which the database accepted, and the user became a blank row and a
 * blank avatar on every surface that shows people (F-138).
 *
 * Reports `{ required: true }` rather than a new key on purpose: the templates
 * already render one message for a missing name, and the two cases want the
 * same sentence. A separate key would mean a second `@if` per field saying the
 * same thing.
 */
export function nonBlankValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value;
  if (typeof value !== 'string') {
    return null;
  }
  return value.trim().length === 0 ? { required: true } : null;
}
