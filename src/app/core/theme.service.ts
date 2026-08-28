import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthService } from './auth.service';
import { DemoService } from './demo.service';
import { toThemePreference, type ThemePreference } from './theme-preference';
// Re-exported so existing importers (and future ones reaching for the obvious
// place) don't need to know the type moved to break an import cycle.
export type { ThemePreference };

const STORAGE_KEY = 'trippy-theme';

function readStoredPreference(): ThemePreference {
  return toThemePreference(localStorage.getItem(STORAGE_KEY));
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly authService = inject(AuthService);
  private readonly demo = inject(DemoService);
  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');

  private readonly _preference = signal<ThemePreference>(readStoredPreference());
  readonly preference = this._preference.asReadonly();

  private readonly _systemPrefersDark = signal(this.media.matches);

  // trippy is a skin over the dark base: the `dark` class supplies the dark
  // coat every dark: utility already paints, and the `trippy` class scopes the
  // psychedelic override layer in styles.css on top of it.
  readonly isDark = computed(() => {
    const preference = this._preference();
    return (
      preference === 'dark' ||
      preference === 'trippy' ||
      (preference === 'system' && this._systemPrefersDark())
    );
  });

  constructor() {
    this.media.addEventListener('change', (event) => this._systemPrefersDark.set(event.matches));
    effect(() => {
      document.documentElement.classList.toggle('dark', this.isDark());
      document.documentElement.classList.toggle('trippy', this._preference() === 'trippy');
    });

    // The account's stored preference is the source of truth once it loads;
    // localStorage is just the pre-load/pre-auth fast path (it's also what
    // the FOUC-prevention inline script in index.html reads, since that runs
    // before any network request could resolve).
    effect(() => {
      const preference = this.authService.profile()?.theme_preference;
      if (preference) {
        this._preference.set(preference);
        localStorage.setItem(STORAGE_KEY, preference);
      }
    });
  }

  setPreference(preference: ThemePreference): void {
    this._preference.set(preference);
    localStorage.setItem(STORAGE_KEY, preference);
    // Demo mode: the theme is the one thing a visitor may change, and it must
    // not outlive the demo. Local only — the server would refuse the write
    // anyway (deny_demo_writes on profiles), and `clearForDemoExit` undoes it.
    if (this.demo.isDemo()) {
      return;
    }
    this.authService.updateThemePreference(preference).catch((err) => {
      console.error('Failed to save theme preference', err);
    });
  }

  /**
   * Demo exit. The stored key is deliberately NOT cleared on an ordinary
   * sign-out (audit/ACCEPTED.md) — a person's own theme should greet them on
   * their next sign-in. A demo visitor's choice is nobody's, so here it goes.
   * The seeded profile theme re-applies through the effect above on the next
   * demo start, which is what makes each visitor's demo begin the same way.
   */
  clearForDemoExit(): void {
    localStorage.removeItem(STORAGE_KEY);
    this._preference.set('system');
  }
}
