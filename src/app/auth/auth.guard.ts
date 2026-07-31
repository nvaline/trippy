import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../core/auth.service';

/**
 * Supabase reports a failed magic-link exchange (expired, already used, etc.)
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

export const guestGuard: CanActivateFn = async () => {
  const authService = inject(AuthService);
  const router = inject(Router);

  await authService.ready;

  if (authService.session()) {
    return router.createUrlTree(['/dashboard']);
  }

  return true;
};
