import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { loginTitle } from './login-title';

/**
 * The invitee's browser tab (F-245, residual).
 *
 * The sign-in screen branches on an invite, but its tab name did not: an
 * invitee saw "You're invited" on the page and "Sign in · trippy" in the tab,
 * the history entry and any bookmark — and the tab is the part that outlives
 * the visit.
 *
 * Driven through the **real router** rather than by calling the function with a
 * hand-made snapshot. The unit is one ternary and testing it directly would
 * prove nothing about the thing that was actually uncertain: whether a route
 * `title` resolver is handed the query parameters, and whether the router
 * applies its result to `document.title`. A stub route with a blank component
 * exercises that wiring without dragging in `guestGuard` and the Supabase
 * client that sits behind it.
 */
@Component({ template: '' })
class BlankComponent {}

describe('the sign-in tab title (F-245)', () => {
  let originalTitle: string;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    originalTitle = document.title;
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: 'login', title: loginTitle, component: BlankComponent }])],
    });
    // One per test — `RouterTestingHarness.create()` refuses a second — so
    // navigations within a spec reuse this one.
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    // Karma's own page title, put back — the runner's tab is not ours to keep.
    document.title = originalTitle;
  });

  async function titleAfterNavigating(url: string): Promise<string> {
    await harness.navigateByUrl(url);
    return document.title;
  }

  it('names the invitation when one brought them here', async () => {
    expect(await titleAfterNavigating('/login?returnUrl=/join/abc123')).toBe("You're invited · trippy");
  });

  it('is the ordinary sign-in title otherwise', async () => {
    expect(await titleAfterNavigating('/login')).toBe('Sign in · trippy');
    expect(await titleAfterNavigating('/login?returnUrl=/experiences/abc/chat')).toBe('Sign in · trippy');
  });

  it('cannot be renamed by a hostile returnUrl', async () => {
    // Same rule as the on-page cue: the value goes through safeReturnUrl first,
    // so a crafted link cannot make the tab claim an invitation exists.
    expect(await titleAfterNavigating('/login?returnUrl=https://attacker.example/join/x'))
      .toBe('Sign in · trippy');
    expect(await titleAfterNavigating('/login?returnUrl=//attacker.example/join/x'))
      .toBe('Sign in · trippy');
  });
});
