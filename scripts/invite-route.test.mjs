import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * `/join/:token` must stay unguarded (F-245).
 *
 * This is the whole finding in one line of routing config. With
 * `canActivate: [authGuard]` on it, every stranger a share link delivered was
 * rewritten to `/login` before `JoinComponent` rendered a character — so the
 * app's only growth loop asked people to sign in to an account they did not
 * have, without ever saying what they had been invited to.
 *
 * **Re-adding the guard breaks nothing that any test would notice.** The app
 * keeps working perfectly for everyone who already has an account; only
 * strangers are turned away, and strangers do not file bug reports. That is
 * exactly the shape of defect a guard like this exists for.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const routes = readFileSync(join(HERE, '..', 'src', 'app', 'app.routes.ts'), 'utf8');

/** The route block for one path, from its `path:` line to the closing brace. */
function routeBlock(path) {
  const start = routes.indexOf(`path: '${path}'`);
  assert.ok(start !== -1, `no route declared for '${path}'`);
  const end = routes.indexOf('\n  },', start);
  return routes.slice(start, end === -1 ? undefined : end);
}

test('the invite landing route has no guard', () => {
  const block = routeBlock('join/:token');
  assert.doesNotMatch(
    block,
    /canActivate/,
    'join/:token is guarded again — every signed-out invitee is bounced to /login before the ' +
      'invitation renders, which is F-245 exactly',
  );
});

test('the routes that should be guarded still are', () => {
  // The pairing rule. A test that only asserts an absence passes just as well
  // against a routing file with no guards at all.
  for (const path of ['profile', 'experiences/new']) {
    assert.match(routeBlock(path), /canActivate: \[authGuard\]/, `${path} lost its guard`);
  }
});

test('the email-link landings have no guard, for a reason of their own', () => {
  // A guard short-circuits on a live session, and reads no error at all on
  // its allow branch (F-130): a signed-in user opening someone else's expired
  // recovery link saw the new-password form for the WRONG account. The same
  // shape applies to /auth/confirm, where the token exchange itself decides
  // who ends up signed in. Both components own the decision instead.
  for (const path of ['reset-password', 'auth/confirm']) {
    assert.doesNotMatch(
      routeBlock(path),
      /canActivate/,
      `${path} grew a guard — its component's own state machine is what stands in for one`,
    );
  }
});

test('the invite page can render without a session', () => {
  // The component is what stands in the gap the guard used to fill: it must
  // branch on the session rather than assume one, and must not attempt a join
  // for someone signed out.
  const component = readFileSync(
    join(HERE, '..', 'src', 'app', 'join', 'join.component.ts'),
    'utf8',
  );
  assert.match(component, /signedOut/, 'JoinComponent no longer branches on the session');
  assert.match(
    component,
    /preview_experience_invite/,
    'JoinComponent no longer previews the invitation — a stranger would see nothing again',
  );
});
