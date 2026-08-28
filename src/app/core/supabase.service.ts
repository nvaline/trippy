import { Injectable, inject, signal } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import type { Database } from './database.types';
import { DemoService } from './demo.service';
import { createInterceptingFetch } from './supabase-fetch';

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
        // (F-122), so per-site handling was never going to hold. The logic
        // lives in supabase-fetch.ts, pure, so it has a spec of its own —
        // this class cannot be built in one without a real client.
        fetch: createInterceptingFetch({
          isDemo: () => this.demo.isDemo(),
          onSessionLoss: () => this.onSessionLoss(),
          onRowGone: () => this.rowGoneAt.update((n) => n + 1),
        }),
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
