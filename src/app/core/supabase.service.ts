import { Injectable } from '@angular/core';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabasePublishableKey);

  /**
   * A client that shares nothing with `client` — no storage, no session, no
   * auto-refresh, and it emits no auth events.
   *
   * For operations that must authenticate without disturbing the signed-in
   * user: verifying a current password before changing it would otherwise
   * replace the caller's own session as a side effect of checking it.
   */
  createIsolatedClient(): SupabaseClient {
    return createClient(environment.supabaseUrl, environment.supabasePublishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
}
