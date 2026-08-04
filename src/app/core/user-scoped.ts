import { effect, inject } from '@angular/core';
import { AuthService } from './auth.service';

/**
 * Clears a root singleton's cache when the signed-in user changes.
 *
 * `providedIn: 'root'` services live for the lifetime of the page, so any
 * user-scoped data they hold outlives the user. Under magic-link sign-in that
 * barely mattered — switching accounts in one tab meant a whole new email round
 * trip, so in practice it never happened. Password sign-in makes it an ordinary
 * motion, and then `ExperienceService` renders the previous account's trips and
 * `FriendsService` their friend list (F-153).
 *
 * Fires only on an actual change. The cache is tagged with the user it was
 * built for at construction time, so the effect's first run — which Angular
 * schedules immediately — is a no-op rather than a redundant clear-and-reload
 * on every cold start.
 *
 * Must be called from an injection context (a field initialiser or a
 * constructor), like `effect` itself.
 */
export function clearOnUserChange(clear: (userId: string | null) => void): void {
  const authService = inject(AuthService);
  let builtFor = authService.userId();

  effect(() => {
    const userId = authService.userId();
    if (userId === builtFor) {
      return;
    }
    builtFor = userId;
    clear(userId);
  });
}
