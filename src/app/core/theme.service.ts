import { Injectable, computed, effect, signal } from '@angular/core';

export type ThemePreference = 'light' | 'dark' | 'system';

const STORAGE_KEY = 'trippy-theme';

function readStoredPreference(): ThemePreference {
  const stored = localStorage.getItem(STORAGE_KEY);
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system';
}

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly media = window.matchMedia('(prefers-color-scheme: dark)');

  private readonly _preference = signal<ThemePreference>(readStoredPreference());
  readonly preference = this._preference.asReadonly();

  private readonly _systemPrefersDark = signal(this.media.matches);

  readonly isDark = computed(() => {
    const preference = this._preference();
    return preference === 'dark' || (preference === 'system' && this._systemPrefersDark());
  });

  constructor() {
    this.media.addEventListener('change', (event) => this._systemPrefersDark.set(event.matches));
    effect(() => document.documentElement.classList.toggle('dark', this.isDark()));
  }

  setPreference(preference: ThemePreference): void {
    this._preference.set(preference);
    localStorage.setItem(STORAGE_KEY, preference);
  }
}
