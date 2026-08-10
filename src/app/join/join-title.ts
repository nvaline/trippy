import { ResolveFn } from '@angular/router';

/**
 * What the browser tab calls the invite landing page (F-245).
 *
 * "Joining · trippy" described what the page used to do — accept an invitation
 * on behalf of someone already signed in. Since the route was unguarded it is
 * usually the first thing a stranger sees, and for them the page is not an
 * action in progress but an invitation to read.
 *
 * A `ResolveFn` for the same reason `loginTitle` is one: the router applies a
 * route's title *after* activation, so a component setting it in `ngOnInit` is
 * racing something that will overwrite it. Static here rather than branching on
 * the preview — the title has to resolve before the RPC has answered, and
 * "You're invited" is true in every branch that matters.
 */
export const joinTitle: ResolveFn<string> = () => "You're invited · trippy";
