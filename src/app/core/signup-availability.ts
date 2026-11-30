import { Injectable, signal } from '@angular/core';

/**
 * Are new accounts open? (Portfolio mode, 2026-11-30.)
 *
 * trippy is kept as a portfolio piece: the demo stays live, existing accounts
 * can still sign in, and new signups are closed by GoTrue's own
 * "Allow new users to sign up" toggle (`disable_signup`). The UI reads that
 * live setting rather than a build flag, so re-opening signups is the one
 * dashboard toggle and needs no rebuild or deploy.
 *
 * Shaped like `DemoService`: no injected dependencies and a default of OPEN,
 * so no existing spec has to know it exists. The app initializer in
 * `app.config.ts` is the only writer, via `readSignupsOpen()` below.
 *
 * Fails OPEN. If the settings read fails, the signup form is shown and GoTrue
 * still refuses the request itself — `describeAuthError` maps that refusal
 * (`signup_disabled`) to the same sentence. A wrongly-closed screen would be
 * the worse failure: it turns away a real person with no way through.
 */
@Injectable({ providedIn: 'root' })
export class SignupAvailability {
  private readonly _open = signal(true);
  readonly open = this._open.asReadonly();

  set(open: boolean): void {
    this._open.set(open);
  }
}

/** Said wherever a signup affordance would have been — one sentence, everywhere. */
export const SIGNUPS_CLOSED_MESSAGE =
  'trippy is a portfolio project, so new accounts are closed. You can still explore the demo.';

/**
 * Reads GoTrue's public settings. `false` only on an explicit
 * `disable_signup: true`; every failure — network, non-2xx, malformed body —
 * answers `true` (see the fail-open note above).
 */
export async function readSignupsOpen(
  supabaseUrl: string,
  publishableKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: publishableKey },
    });
    if (!response.ok) {
      return true;
    }
    const body: unknown = await response.json();
    return !(typeof body === 'object' && body !== null && (body as { disable_signup?: unknown }).disable_signup === true);
  } catch {
    return true;
  }
}
