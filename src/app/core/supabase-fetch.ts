import { demoRefusalResponse, isDemoBlockedRequest } from './demo-requests';

/**
 * A 401 from PostgREST or storage means the JWT is gone or expired — the
 * session is dead, whatever the calling store thought it was doing.
 *
 * Endpoints under `/auth/v1/` are excluded on purpose: those are auth-js's own
 * traffic, including its token refreshes, and it already raises its own events
 * for them. Treating a failed refresh here as well would react twice to one
 * thing. A wrong password is a 400, so it can never be mistaken for this.
 */
export function isSessionLoss(url: string, status: number): boolean {
  return status === 401 && !url.includes('/auth/v1/');
}

/**
 * A response shaped like "the thing you wrote against isn't there any more".
 *
 * **403** is an RLS refusal (`42501`). Once an experience is deleted its
 * `experience_members` rows go with it, so every policy on the page stops
 * matching at once. **409** is a constraint conflict, of which the relevant one
 * is `23503` — a foreign key pointing at a parent row that has been removed,
 * which is what posting a comment on a deleted photo produces.
 *
 * This is deliberately a **hint, not a conclusion.** It cannot read the body to
 * check the SQLSTATE without consuming it, and 409 also covers unique
 * violations that mean nothing of the sort. So it only asks a listener to go and
 * *verify*; a false positive costs one GET and changes nothing on screen. That
 * asymmetry is what makes it safe to key on status alone.
 */
export function looksLikeMissingRow(url: string, status: number): boolean {
  return (status === 403 || status === 409) && !url.includes('/auth/v1/');
}

export interface InterceptingFetchHooks {
  /** Is the session the shared read-only demo account right now? */
  isDemo: () => boolean;
  onSessionLoss: () => void;
  onRowGone: () => void;
  /** The real fetch. Injected so the spec can hand in a fake. */
  fetchImpl?: typeof fetch;
}

/**
 * The one interception point for every request the Supabase client makes —
 * including ones nobody has written yet (F-122). Pure, so it can be specified
 * and mutated without building a real client, whose timers hang every
 * `whenStable`.
 *
 * Order matters: the demo refusal comes BEFORE the network. In demo mode a
 * request that is not a read is answered locally with a 423 and never sent
 * (`demo-requests.ts` for the rule and for why this is UX, not the boundary).
 */
export function createInterceptingFetch(hooks: InterceptingFetchHooks): typeof fetch {
  const realFetch = hooks.fetchImpl ?? fetch;
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (hooks.isDemo()) {
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      if (isDemoBlockedRequest(url, method)) {
        return demoRefusalResponse();
      }
    }
    const response = await realFetch(input, init);
    if (isSessionLoss(url, response.status)) {
      hooks.onSessionLoss();
    } else if (looksLikeMissingRow(url, response.status)) {
      hooks.onRowGone();
    }
    return response;
  };
}
