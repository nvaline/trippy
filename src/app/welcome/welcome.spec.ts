import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WelcomeComponent } from './welcome.component';

/**
 * The welcome screen's two calls to action must lead to two different places.
 *
 * They didn't: "Get Started" and "I already have an account" were buttons
 * calling `getStarted()` and `signIn()`, methods with identical bodies that
 * both navigated to `/login` (F-094). Once `/signup` existed, the primary CTA
 * was actively wrong — a first-time visitor tapped "Get Started" and landed on
 * "Welcome back — enter your details."
 *
 * These specs assert destinations rather than labels wherever they can, since
 * the copy is the part most likely to be revised.
 */
describe('WelcomeComponent', () => {
  let fixture: ComponentFixture<WelcomeComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [WelcomeComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(WelcomeComponent);
    fixture.detectChanges();
  });

  /** The rendered hrefs of the two calls to action, in document order. */
  function ctaHrefs(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('a'))
      .map((a) => (a as HTMLAnchorElement).getAttribute('href'))
      .filter((href): href is string => href !== '/privacy' && href !== '/terms' && href !== null);
  }

  it('sends a new visitor to signup, not to the sign-in form', () => {
    expect(ctaHrefs()[0]).toBe('/signup');
  });

  it('sends a returning visitor to login', () => {
    expect(ctaHrefs()[1]).toBe('/login');
  });

  it('never points both calls to action at the same place', () => {
    // The actual defect. Stated as its own assertion so a future edit that
    // makes them agree again fails here by name.
    const hrefs = ctaHrefs();
    expect(hrefs.length).toBe(2);
    expect(new Set(hrefs).size).toBe(2);
  });

  it('labels the primary action as account creation', () => {
    const primary = fixture.nativeElement.querySelector('a[href="/signup"]') as HTMLAnchorElement;
    expect(primary.textContent!.trim().toLowerCase()).toContain('account');
  });

  it('keeps the legal links reachable from the signed-out screen', () => {
    // F-172's surface: these have to exist somewhere a signed-out user can
    // reach, and this is that screen.
    const all = Array.from(fixture.nativeElement.querySelectorAll('a')).map((a) =>
      (a as HTMLAnchorElement).getAttribute('href'),
    );
    expect(all).toContain('/privacy');
    expect(all).toContain('/terms');
  });

  it('holds no navigation logic of its own', () => {
    // The component is deliberately empty: destinations live in the template
    // where a reviewer sees them side by side.
    expect(Object.getOwnPropertyNames(WelcomeComponent.prototype)).toEqual(['constructor']);
  });
});
