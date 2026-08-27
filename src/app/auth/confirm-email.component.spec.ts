import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { ConfirmEmailComponent } from './confirm-email.component';
import { AuthService } from '../core/auth.service';

/**
 * The landing for an emailed link (2026-08-27).
 *
 * The template now links to `/auth/confirm` on our origin with a `token_hash`
 * instead of to GoTrue's `/verify` on supabase.co. Three things are load-
 * bearing and each has a spec whose deletion of the guarding line goes red:
 *
 *   - the exchange happens (a link that renders "confirming" forever is the
 *     old spam problem replaced by a worse one);
 *   - `next` is reduced to a SAME-ORIGIN path — `{{ .RedirectTo }}` is the
 *     absolute URL the app sent, and GoTrue admits any loopback literal
 *     there regardless of the allow-list (F-134);
 *   - a `type` outside the whitelist never reaches `verifyOtp`.
 */
describe('ConfirmEmailComponent', () => {
  const ORIGIN = 'https://itrippy.net';

  let fixture: ComponentFixture<ConfirmEmailComponent>;
  let verifyCalls: { tokenHash: string; type: string }[];
  let verifyRejects: Error | null;
  let resendCalls: { email: string; redirectPath: string }[];
  let navigateByUrl: jasmine.Spy;

  function build(query: Record<string, string>): void {
    verifyCalls = [];
    resendCalls = [];

    TestBed.configureTestingModule({
      imports: [ConfirmEmailComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            authWebOrigin: () => ORIGIN,
            verifyEmailLink: (tokenHash: string, type: string) => {
              verifyCalls.push({ tokenHash, type });
              return verifyRejects ? Promise.reject(verifyRejects) : Promise.resolve();
            },
            resendSignupConfirmation: (email: string, redirectPath: string) => {
              resendCalls.push({ email, redirectPath });
              return Promise.resolve();
            },
          },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
        },
      ],
    });
    // Installed immediately before the act: the exchange starts in the
    // constructor, so createComponent IS the press being measured.
    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(ConfirmEmailComponent);
    fixture.detectChanges();
  }

  function text(): string {
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  beforeEach(() => {
    verifyRejects = null;
  });

  it('exchanges the token_hash and lands on the sanitised next path', async () => {
    build({ token_hash: 'abc123', type: 'email', next: `${ORIGIN}/join/tok-1` });
    expect(text()).toContain('Confirming your email');

    await fixture.whenStable();

    expect(verifyCalls).toEqual([{ tokenHash: 'abc123', type: 'email' }]);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/join/tok-1');
  });

  it('keeps the query of a next that is itself a reset-password detour (F-137)', async () => {
    build({ token_hash: 'abc123', type: 'recovery', next: `${ORIGIN}/reset-password?returnUrl=%2Fjoin%2Ftok-1` });
    await fixture.whenStable();

    expect(verifyCalls).toEqual([{ tokenHash: 'abc123', type: 'recovery' }]);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/reset-password?returnUrl=%2Fjoin%2Ftok-1');
  });

  it('never navigates off the origin the link was pinned to — loopback included (F-134)', async () => {
    build({ token_hash: 'abc123', type: 'email', next: 'http://127.0.0.1:8080/steal' });
    await fixture.whenStable();

    // The exchange still happens — the person clicked their own link — but
    // the attacker-chosen destination does not.
    expect(verifyCalls.length).toBe(1);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('refuses a type it did not put in any template without calling verifyOtp', () => {
    build({ token_hash: 'abc123', type: 'magiclink', next: `${ORIGIN}/dashboard` });

    expect(verifyCalls).toEqual([]);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(text()).toContain("This link didn't work");
    expect(text()).toContain("isn't one we sent");
  });

  it('shows the refusal and a resend for a confirmation link GoTrue rejects', async () => {
    verifyRejects = Object.assign(new Error('Email link is invalid or has expired'), { code: 'otp_expired' });
    build({ token_hash: 'stale', type: 'email', next: `${ORIGIN}/join/tok-1` });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(text()).toContain('This link has expired or was already used.');
    expect(fixture.nativeElement.querySelector('#email')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/forgot-password"]')).toBeNull();
  });

  it('sends a recovery link that failed back through /forgot-password instead', async () => {
    verifyRejects = new Error('nope');
    build({ token_hash: 'stale', type: 'recovery', next: `${ORIGIN}/reset-password` });
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('#email')).toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/forgot-password"]')).not.toBeNull();
  });

  it('resends to the typed address with the same onward path, then disables itself', async () => {
    verifyRejects = new Error('nope');
    build({ token_hash: 'stale', type: 'email', next: `${ORIGIN}/join/tok-1` });
    await fixture.whenStable();
    fixture.detectChanges();

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#email');
    input.value = '  someone@example.com ';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(resendCalls).toEqual([{ email: 'someone@example.com', redirectPath: '/join/tok-1' }]);
    expect(text()).toContain('Sent.');
    expect(fixture.nativeElement.querySelector('form')).toBeNull();
  });

  it('refuses a resend for an address that is not one, keeping what was typed (form contract)', async () => {
    verifyRejects = new Error('nope');
    build({ token_hash: 'stale', type: 'email', next: `${ORIGIN}/join/tok-1` });
    await fixture.whenStable();
    fixture.detectChanges();

    const input: HTMLInputElement = fixture.nativeElement.querySelector('#email');
    input.value = 'not-an-address';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    // The three obligations: nothing sent, the input survives, and a message
    // that names the problem is perceivable.
    expect(resendCalls).toEqual([]);
    expect(input.value).toBe('not-an-address');
    const alerts = Array.from(fixture.nativeElement.querySelectorAll('[role="alert"]') as NodeListOf<HTMLElement>).map(
      (el) => el.textContent?.trim(),
    );
    expect(alerts).toContain('Enter the address you signed up with.');
  });

  it('tells someone with no token to open the link from their email', () => {
    build({});

    expect(verifyCalls).toEqual([]);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(text()).toContain('Open the link from your email');
  });
});
