import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type, signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';
import { SignupComponent } from './signup.component';
import { WelcomeComponent } from '../welcome/welcome.component';
import { JoinComponent } from '../join/join.component';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import { SignupAvailability } from '../core/signup-availability';

/**
 * Portfolio mode (2026-11-30): with GoTrue's signups closed, no screen may
 * offer a "Create an account" that can only be refused (F-106: explain, never
 * disable silently). Each door that led to /signup leads to /demo instead and
 * says why; Sign in stays for the accounts that already exist.
 *
 * Every case is asserted in BOTH states, so deleting either branch fails:
 * open must still lead to /signup, closed must not.
 *
 * Destinations rather than labels, following welcome.spec.ts.
 */
describe('signups closed (portfolio mode)', () => {
  let fixture: ComponentFixture<unknown>;

  async function build<T>(component: Type<T>, open: boolean, params: Record<string, string> = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal(null),
            userId: () => null,
            signInWithPassword: () => Promise.resolve(),
            signUpWithPassword: () => Promise.resolve(true),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: convertToParamMap(params),
              paramMap: new Map([['token', 'abc123']]),
            },
          },
        },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              rpc: () =>
                Promise.resolve({
                  data: [{ status: 'valid', experience_name: 'Tahoe', inviter_name: 'Alex', member_count: 2 }],
                  error: null,
                }),
            },
          },
        },
        { provide: ExperienceService, useValue: { joinByToken: () => Promise.resolve({ id: 'e1' }) } },
      ],
    }).compileComponents();

    // Set BEFORE the first render: the initializer has normally answered by
    // the time anyone reaches these screens.
    TestBed.inject(SignupAvailability).set(open);
    fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const hrefs = () =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('a')).map((a) =>
      (a.getAttribute('href') ?? '').split('?')[0],
    );
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  describe('welcome', () => {
    it('open: leads with signup, demo is the quiet extra', async () => {
      await build(WelcomeComponent, true);
      expect(hrefs()[0]).toBe('/signup');
      expect(hrefs()).toContain('/demo');
    });

    it('closed: leads with the demo, offers no signup, says why', async () => {
      await build(WelcomeComponent, false);
      expect(hrefs()[0]).toBe('/demo');
      expect(hrefs()).not.toContain('/signup');
      expect(hrefs()).withContext('existing accounts can still sign in').toContain('/login');
      expect(text()).toMatch(/portfolio/i);
    });
  });

  describe('signup', () => {
    it('open: shows the form', async () => {
      await build(SignupComponent, true);
      expect((fixture.nativeElement as HTMLElement).querySelector('form')).not.toBeNull();
    });

    it('closed: replaces the form with the reason, the demo and sign in', async () => {
      await build(SignupComponent, false);
      expect((fixture.nativeElement as HTMLElement).querySelector('form')).toBeNull();
      expect(hrefs()).toContain('/demo');
      expect(hrefs()).toContain('/login');
      expect(text()).toMatch(/portfolio/i);
    });
  });

  describe('login', () => {
    it('open: "New to trippy?" leads to signup', async () => {
      await build(LoginComponent, true);
      expect(hrefs()).toContain('/signup');
    });

    it('closed: "New to trippy?" leads to the demo', async () => {
      await build(LoginComponent, false);
      expect(hrefs()).not.toContain('/signup');
      expect(hrefs()).toContain('/demo');
    });

    it('closed, arriving from an invite: no signup, the reason, and the form to sign in', async () => {
      await build(LoginComponent, false, { returnUrl: '/join/abc123' });
      expect(hrefs()).not.toContain('/signup');
      expect(text()).toMatch(/portfolio/i);
      expect((fixture.nativeElement as HTMLElement).querySelector('form')).not.toBeNull();
    });

    it('open, arriving from an invite: still leads with signup', async () => {
      await build(LoginComponent, true, { returnUrl: '/join/abc123' });
      expect(hrefs()).toContain('/signup');
    });
  });

  describe('invite link, signed out', () => {
    it('open: offers an account to join', async () => {
      await build(JoinComponent, true);
      expect(hrefs()).toContain('/signup');
    });

    it('closed: offers the demo and sign in, not an account', async () => {
      await build(JoinComponent, false);
      expect(hrefs()).not.toContain('/signup');
      expect(hrefs()).toContain('/demo');
      expect(hrefs()).toContain('/login');
      expect(text()).toMatch(/portfolio/i);
    });
  });
});
