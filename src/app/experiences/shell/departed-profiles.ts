import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { clearOnUserChange } from '../../core/user-scoped';
import { ExperienceMember, colorForId, initialsForName, presentableName } from '../../dashboard/experience';

/**
 * The fallback half of "who wrote this row": people who are NOT on the current
 * roster — departed members, deleted accounts (their profile survives as the
 * anonymised shell, F-243), or a roster that simply hasn't caught up yet.
 *
 * Extracted from ExperienceContext (F-294) because PhotoDetailComponent is
 * routed outside the experience shell where the context is provided, and its
 * private fallback was a strictly weaker copy — no cache, no profile lookup —
 * so a departed commenter could NEVER become their real name or the "Deleted
 * user" string the privacy policy promises. One resolver, one cache, no more
 * weak copies: the context and photo-detail both delegate here.
 *
 * Root-provided deliberately: a profile's display data is global, not
 * per-experience, so the cache is one lookup per id per session rather than
 * per page visit. Cleared on user change like every user-scoped cache.
 */
@Injectable({ providedIn: 'root' })
export class DepartedProfiles {
  private readonly supabase = inject(SupabaseService);

  private readonly profiles = signal<ReadonlyMap<string, ExperienceMember>>(new Map());
  private readonly lookups = new Set<string>();

  constructor() {
    clearOnUserChange(() => {
      this.profiles.set(new Map());
      this.lookups.clear();
    });
  }

  /**
   * The cached profile, a fresh lookup's placeholder, or the placeholder
   * forever if no profile exists. Template-safe by construction: synchronous
   * in every branch, with the lookup's signal write deferred past the current
   * render pass, and `lookups` capping it at one network call per id — so a
   * template calling this converges in one extra change-detection pass and
   * cannot loop.
   */
  resolve(userId: string): ExperienceMember {
    const known = this.profiles().get(userId);
    if (known) {
      return known;
    }

    this.lookUp(userId);
    return {
      id: userId,
      displayName: 'Unknown user',
      initials: '?',
      color: 'bg-gray-400',
      // Never 'owner': a placeholder standing in for a member the list has
      // not caught up on must not be read as owning anything.
      role: 'member',
    };
  }

  private lookUp(userId: string): void {
    if (this.lookups.has(userId)) {
      return;
    }
    this.lookups.add(userId);

    // Deferred: resolve() is called from templates mid-render, and kicking
    // off work that writes a signal belongs after the current pass.
    queueMicrotask(() => {
      void (async () => {
        const { data } = await this.supabase.client
          .from('profiles')
          .select('id, display_name, avatar_url')
          .eq('id', userId)
          .maybeSingle();
        // No row (or a failed read) leaves the placeholder — and the lookup is
        // deliberately not retried: a profile that does not exist now will not
        // exist on the next render either, and re-asking per render is a loop.
        if (!data) {
          return;
        }

        const displayName = presentableName(data.display_name);
        this.profiles.update((profiles) =>
          new Map(profiles).set(userId, {
            id: userId,
            displayName,
            initials: initialsForName(displayName),
            color: colorForId(userId),
            role: 'member',
          }),
        );
      })();
    });
  }
}
