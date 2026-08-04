export type ThemePreference = 'light' | 'dark' | 'system' | 'trippy';

/**
 * Narrows an untrusted string to a theme the app can actually render.
 *
 * Two callers, and the reason is the same in both: the value arrives as a bare
 * string from a store that cannot enforce the union. `localStorage` obviously
 * can't. Less obviously, neither can Postgres — `profiles.theme_preference` is
 * `text` with a check constraint, not an enum, so the generated database types
 * report it as `string` (F-152). The app had been asserting the narrower type
 * for free, which the typed client stopped allowing.
 *
 * Falls back rather than throwing, deliberately: if a migration ever adds a
 * fifth theme, an older client should render the default instead of failing on
 * a value it has no styles for.
 *
 * Lives apart from `theme.service.ts` because that imports `AuthService`, and
 * `AuthService` needs this — a shared type file breaks the cycle that a shared
 * *function* would otherwise create.
 */
export function toThemePreference(value: string | null | undefined): ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system' || value === 'trippy'
    ? value
    : 'system';
}
