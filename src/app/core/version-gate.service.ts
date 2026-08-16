import { Injectable, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { SupabaseService } from './supabase.service';

/**
 * The version lever (WP-A5 / store roadmap AS-23): at launch, a native build
 * asks the database whether it is too old to run, and if so blocks itself
 * behind a forced-upgrade screen.
 *
 * This exists because a bundled native client lives for weeks against a
 * forward-only-migrating schema — F-181's stale-CHUNK failure transposed into
 * a stale-CLIENT one. The web client is never gated: it always deploys with
 * the database, so `environment.nativeBuild` is null and this whole path is
 * inert on the web. It ships before build 1 so the first breaking migration
 * has a brake.
 *
 * Fail OPEN, everywhere: a fetch error, a missing row, a slow network — none
 * of them may brick the app over a version check (the storage-cap precedent).
 * Only a definite `min_build` strictly greater than the running build blocks,
 * and the block is set asynchronously (never awaited at boot), so a too-old
 * client renders for one beat and is then covered rather than hanging on a
 * blank screen.
 */
@Injectable({ providedIn: 'root' })
export class VersionGateService {
  private readonly supabase = inject(SupabaseService);

  private readonly _blocked = signal(false);
  /** True only when this is a native build provably below the floor. */
  readonly blocked = this._blocked.asReadonly();

  /** Where the forced-upgrade screen sends people; null on web. */
  readonly storeUrl = environment.storeListingUrl;

  /**
   * Called once at boot (fire-and-forget). Returns immediately on the web
   * build; on native it reads the floor for this platform and blocks if the
   * bundled build is below it.
   */
  async check(): Promise<void> {
    const build = environment.nativeBuild;
    const platform = environment.nativePlatform;
    if (build === null || platform === null) {
      // Web build — never gated.
      return;
    }

    try {
      const { data, error } = await this.supabase.client
        .from('client_requirements')
        .select('min_build')
        .eq('platform', platform)
        .maybeSingle();

      // Fail open: only a row that definitively says we are too old blocks.
      if (error || !data) {
        return;
      }
      if (build < data.min_build) {
        this._blocked.set(true);
      }
    } catch {
      // Fail open — a version check must never be the thing that stops the app.
    }
  }
}
