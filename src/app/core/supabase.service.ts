import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import type { Database } from './database.types';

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

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  /**
   * Called when a request comes back 401. `AuthService` installs the real
   * handler; until then this is a no-op, because the client is constructed as
   * a field initialiser and the two services would otherwise need each other
   * at construction time.
   */
  private onSessionLoss: () => void = () => undefined;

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
          const response = await fetch(input, init);
          const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (isSessionLoss(url, response.status)) {
            this.onSessionLoss();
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
