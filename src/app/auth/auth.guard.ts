import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';

/**
 * Supabase reports a failed email-link exchange — confirmation or recovery
 * link expired, already used, etc. —
 * by appending error params to the URL fragment instead of throwing — surface
 * that instead of silently bouncing back to a blank login form.
 */
function authErrorFromUrl(): string | null {
  const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
  const description = new URLSearchParams(hash).get('error_description');
  return description ? description.replace(/\+/g, ' ') : null;
}

export const authGuard: CanActivateFn = async (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  await authService.ready;

  if (authService.session()) {
    return true;
  }

  const authError = authErrorFromUrl();
  return router.createUrlTree(['/login'], {
    queryParams: { returnUrl: state.url, ...(authError ? { authError } : {}) },
  });
};

export const guestGuard: CanActivateFn = async (route) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  await authService.ready;

  // A signed-in user landing here with an error fragment still forwards to
  // /dashboard: their dominant case is a double-clicked link that already
  // succeeded, and routing them to /login to show the error would just bounce
  // them straight back through this guard (F-120, scope note).
  if (authService.session()) {
    return router.createUrlTree(['/dashboard']);
  }

  // `/` is where GoTrue sends every redirect it declines, so a failed link's
  // error fragment lands on guestGuard routes, not authGuard ones (F-120).
  // The queryParamMap check breaks the redirect loop: guards run before the
  // browser URL commits, so window.location.hash still holds the old fragment
  // when this guard re-runs for its own redirect to /login.
  const authError = authErrorFromUrl();
  if (authError && !route.queryParamMap.has('authError')) {
    return router.createUrlTree(['/login'], { queryParams: { authError } });
  }

  return true;
};
