import { ResolveFn } from '@angular/router';
import { isInviteReturnUrl } from './return-url';

/**
 * What the browser tab calls the sign-in screen (F-245, residual).
 *
 * The screen itself branches on an invite — heading, subtitle and which action
 * leads — but its `title` was the route's static string, so an invitee's tab,
 * history entry and bookmark still read "Sign in" while the page in front of
 * them said "You're invited". The tab is also the part that survives: it is
 * what a backgrounded invitation looks like an hour later.
 *
 * A `ResolveFn` rather than a component-side `Title.setTitle`, because the
 * router applies the route's title *after* activation — a component setting it
 * on construction or in `ngOnInit` is racing something that is going to
 * overwrite it. Resolving it here means the router computes the title from the
 * same query parameter the guard just wrote, with no ordering to get wrong,
 * and no global `TitleStrategy` introduced for one screen.
 */
export const loginTitle: ResolveFn<string> = (route) =>
  isInviteReturnUrl(route.queryParamMap.get('returnUrl'))
    ? "You're invited · trippy"
    : 'Sign in · trippy';
