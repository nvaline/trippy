/**
 * Supabase reports a failed email-link exchange — confirmation or recovery
 * link expired, already used, etc. — by appending error params to the URL
 * fragment instead of throwing.
 *
 * This lives apart from `auth.guard.ts` because two places need it and they
 * are reached under opposite conditions. `authGuard` reads it on its *deny*
 * branch, so a live session short-circuits it entirely; that is why a signed-in
 * user landing on `/reset-password` with an expired link saw no error at all
 * and was offered the form anyway (F-130).
 */
export function authErrorFromUrl(): string | null {
  const hash = window.location.hash.startsWith('#')
    ? window.location.hash.slice(1)
    : window.location.hash;
  const description = new URLSearchParams(hash).get('error_description');
  return description ? description.replace(/\+/g, ' ') : null;
}
