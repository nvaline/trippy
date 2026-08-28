import { Injectable, inject, signal } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import type { Database } from './database.types';
import { DemoService } from './demo.service';
import { demoRefusalResponse, isDemoBlockedRequest } from './demo-requests';

/**
 * A 401 from PostgREST or storage means the JWT is gone or expired — the
 * session is dead, whatever the calling store thought it was doing.
 *
 * Endpoints under `/auth/v1/` are excluded on purpose: those are auth-js's own
 * traffic, including its token refreshes, and it already raises its own events
 * for them. Treating a failed refresh here as well would react twice to one
 * thing. A wrong password is a 400, so it can never be mistaken for this.
 */
function isSessionLoss(url: string, status: number): boolean {
  return status === 401 && !url.includes('/auth/v1/');
}

/**
 * A response shaped like "the thing you wrote against isn't there any more".
 *
 * **403** is an RLS refusal (`42501`). Once an experience is deleted its
 * `experience_members` rows go with it, so every policy on the page stops
 * matching at once. **409** is a constraint conflict, of which the relevant one
 * is `23503` — a foreign key pointing at a parent row that has been removed,
 * which is what posting a comment on a deleted photo produces.
 *
 * This is deliberately a **hint, not a conclusion.** It cannot read the body to
 * check the SQLSTATE without consuming it, and 409 also covers unique
 * violations that mean nothing of the sort. So it only asks a listener to go and
 * *verify*; a false positive costs one GET and changes nothing on screen. That
 * asymmetry is what makes it safe to key on status alone.
 */
function looksLikeMissingRow(url: string, status: number): boolean {
  return (status === 403 || status === 409) && !url.includes('/auth/v1/');
}

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  /**
   * Called when a request comes back 401. `AuthService` installs the real
   * handler; until then this is a no-op, because the client is constructed as
   * a field initialiser and the two services would otherwise need each other
   * at construction time.
   */
  private onSessionLoss: () => void = () => undefined;

  /**
   * Bumped whenever a response looks like a write against a row that is gone
   * (see `looksLikeMissingRow`). Page-scoped services watch it and re-verify
   * what they are displaying — the mechanism behind F-115's ghost pages, where
   * a deleted experience kept rendering "You owe $4.00" with live settle-up
   * buttons and every action failed with a transient-sounding "Try again".
   *
   * A counter rather than a handler slot, because more than one page-scoped
   * consumer exists at a time (the experience shell and the photo page) and a
   * single registered callback would have them overwrite each other. A counter
   * rather than a boolean, so two consecutive failures are two events.
   */
  readonly rowGoneAt = signal(0);

  /**
   * Demo mode's one client-side seam. In demo, every request that is not a
   * read is answered here with a refusal before it leaves the browser — see
   * `demo-requests.ts` for the rule and for why this is UX, not the boundary.
   * `DemoService` has no dependencies, so injecting it here creates no cycle
   * with `AuthService`, which is what sets it.
   */
  private readonly demo = inject(DemoService);

  readonly client: SupabaseClient<Database> = createClient<Database>(
    environment.supabaseUrl,
    environment.supabasePublishableKey,
    {
      global: {
        // One interception point for every request the app will ever make,
        // including ones nobody has written yet. The alternative — teaching
        // each call site to recognise a dead session — was measured at 35
        // "Try again" strings of which only 7 route through a shared helper
        // (F-122), so per-site handling was never going to hold.
        fetch: async (input, init) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (this.demo.isDemo()) {
            const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
            if (isDemoBlockedRequest(url, method)) {
              return demoRefusalResponse();
            }
          }
          const response = await fetch(input, init);
          if (isSessionLoss(url, response.status)) {
            this.onSessionLoss();
          } else if (looksLikeMissingRow(url, response.status)) {
            this.rowGoneAt.update((n) => n + 1);
          }
          return response;
        },
      },
    },
  );

  /** Wired once, by `AuthService`. */
  registerSessionLossHandler(handler: () => void): void {
    this.onSessionLoss = handler;
  }

  /**
   * A client that shares nothing with `client` — no storage, no session, no
   * auto-refresh, and it emits no auth events.
   *
   * For operations that must authenticate without disturbing the signed-in
   * user: verifying a current password before changing it would otherwise
   * replace the caller's own session as a side effect of checking it.
   */
  createIsolatedClient(): SupabaseClient<Database> {
    return createClient<Database>(environment.supabaseUrl, environment.supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
}
