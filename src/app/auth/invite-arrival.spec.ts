import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type, signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';
import { SignupComponent } from './signup.component';
import { isInviteReturnUrl } from './return-url';
import { AuthService } from '../core/auth.service';

/**
 * What an invitee sees at the door (F-245).
 *
 * `/join/:token` is behind `authGuard`, so the share link — the only growth
 * loop the product has — delivers every stranger to
 * `/login?returnUrl=/join/<token>`, which read **"Sign in — Welcome back, enter
 * your details."** Nothing named the invitation, and the full-width primary was
 * *Sign in*: the one action someone without an account cannot take, while
 * "Create an account" was a small text link underneath.
 *
 * This is the interim fix, which is why the assertions are careful about what
 * they do *not* claim. The screen cannot name the experience or the inviter —
 * that needs a token-reading RPC callable without a session — so it says only
 * what `returnUrl` proves. What it can do is change which action leads.
 *
 * Following `welcome.spec.ts`'s rule, destinations are asserted rather than
 * labels wherever possible; the one unavoidable copy assertion is matched
 * loosely (`/invit/i`) so a rewrite of the sentence is not a test failure.
 */
describe('arriving from an invite (F-245)', () => {
  const INVITE = '/join/abc123';

  async function build<T>(component: Type<T>, params: Record<string, string>) {
    await TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal(null),
            signInWithPassword: () => Promise.resolve(),
            signUpWithPassword: () => Promise.resolve(true),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(params) } },
        },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return fixture;
  }

  function hrefs(fixture: ComponentFixture<unknown>): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('a'))
      .map((a) => (a as HTMLAnchorElement).getAttribute('href'))
      .filter((href): href is string => href !== null);
  }

  /** The first link that is a call to action rather than boilerplate. */
  function leadingCta(fixture: ComponentFixture<unknown>): string | undefined {
    return hrefs(fixture).find((href) => !href.startsWith('/privacy') && !href.startsWith('/terms'));
  }

  function text(fixture: ComponentFixture<unknown>): string {
    return fixture.nativeElement.textContent as string;
  }

  describe('the sign-in screen', () => {
    it('leads with Create an account, carrying the invite', async () => {
      const fixture = await build(LoginComponent, { returnUrl: INVITE });

      // The behavioural half of the finding: the first action offered is the
      // one an invitee can actually complete, and it does not lose the token.
      expect(leadingCta(fixture)).toBe(`/signup?returnUrl=${encodeURIComponent(INVITE)}`);
    });

    it('says an invitation is what brought them here', async () => {
      const fixture = await build(LoginComponent, { returnUrl: INVITE });

      expect(text(fixture)).toMatch(/invit/i);
      expect(text(fixture)).not.toContain('Welcome back');
    });

    it('still offers sign-in, for the invitee who already has an account', async () => {
      // The lazy fix would be to send invitees to /signup and be done, which
      // strands every existing member who was invited to a second experience.
      const fixture = await build(LoginComponent, { returnUrl: INVITE });
      const submit: HTMLButtonElement = fixture.nativeElement.querySelector('button[type="submit"]');

      expect(submit.textContent!.trim()).toBe('Sign in');
      expect(fixture.nativeElement.querySelector('#email')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('#password')).not.toBeNull();
    });

    it('drops the ← Back link that would lose the token', async () => {
      // It points at `/` and carries nothing — a third site of F-137's class.
      const fixture = await build(LoginComponent, { returnUrl: INVITE });

      expect(hrefs(fixture)).not.toContain('/');
    });

    it('is unchanged for an ordinary sign-in', async () => {
      const fixture = await build(LoginComponent, {});

      expect(text(fixture)).toContain('Welcome back');
      expect(text(fixture)).not.toMatch(/invit/i);
      expect(hrefs(fixture)).toContain('/');
    });

    it('does not treat every returnUrl as an invitation', async () => {
      const fixture = await build(LoginComponent, { returnUrl: '/experiences/abc/chat' });

      expect(text(fixture)).not.toMatch(/invit/i);
    });

    it('cannot be made to show an invitation by a hostile returnUrl', async () => {
      // The cue is cosmetic, but a screen that says "you're invited" because an
      // attacker put /join/ in a link is a phishing primitive, and the rule in
      // return-url.ts is that the value is sanitised at every hop.
      for (const hostile of ['https://attacker.example/join/x', '//attacker.example/join/x']) {
        const fixture = await build(LoginComponent, { returnUrl: hostile });
        expect(text(fixture)).withContext(hostile).not.toMatch(/invit/i);
        TestBed.resetTestingModule();
      }
    });
  });

  describe('the signup screen', () => {
    it('confirms the invitation without claiming to know which one', async () => {
      const fixture = await build(SignupComponent, { returnUrl: INVITE });

      expect(text(fixture)).toMatch(/invit/i);
      // Still the ordinary signup form — the cue is additive.
      expect(fixture.nativeElement.querySelector('#displayName')).not.toBeNull();
    });

    it('says nothing about invitations on an ordinary signup', async () => {
      const fixture = await build(SignupComponent, {});

      expect(text(fixture)).not.toMatch(/invit/i);
    });
  });

  describe('isInviteReturnUrl', () => {
    it('recognises a join link, with or without a query', () => {
      expect(isInviteReturnUrl('/join/abc')).toBeTrue();
      expect(isInviteReturnUrl('/join/abc?ref=x')).toBeTrue();
    });

    it('rejects near-misses that are not a single token', () => {
      expect(isInviteReturnUrl('/join/')).toBeFalse();
      expect(isInviteReturnUrl('/join')).toBeFalse();
      expect(isInviteReturnUrl('/join/a/b')).toBeFalse();
      expect(isInviteReturnUrl('/joining/abc')).toBeFalse();
    });

    it('rejects anything that leaves the origin, via safeReturnUrl', () => {
      expect(isInviteReturnUrl('//attacker.example/join/x')).toBeFalse();
      expect(isInviteReturnUrl('https://attacker.example/join/x')).toBeFalse();
      expect(isInviteReturnUrl('/\\attacker.example/join/x')).toBeFalse();
    });

    it('is false for the ordinary cases', () => {
      expect(isInviteReturnUrl('/dashboard')).toBeFalse();
      expect(isInviteReturnUrl(null)).toBeFalse();
      expect(isInviteReturnUrl('')).toBeFalse();
    });
  });
});
