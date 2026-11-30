import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { DemoStartComponent } from './demo-start.component';
import { AuthService } from '../core/auth.service';
import { SignupAvailability } from '../core/signup-availability';

/**
 * `/demo` decides between starting, "you're already signed in", busy and
 * failed — and the one thing it must never do is replace a real person's
 * session without asking.
 */
describe('DemoStartComponent', () => {
  let fixture: ComponentFixture<DemoStartComponent>;
  let navigateByUrl: jasmine.Spy;
  let starts: number;
  let startRejects: unknown;
  let signOuts: number;
  const session = signal<{ user: { email: string } } | null>(null);
  const isDemo = signal(false);

  /** Defaults to already-settled; the race spec replaces it. */
  let demoSettled: Promise<void> = Promise.resolve();

  function build(): void {
    starts = 0;
    signOuts = 0;
    TestBed.configureTestingModule({
      imports: [DemoStartComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            ready: Promise.resolve(),
            get demoSettled() {
              return demoSettled;
            },
            session,
            isDemo,
            startDemo: () => {
              starts++;
              return startRejects ? Promise.reject(startRejects) : Promise.resolve();
            },
            signOut: () => {
              signOuts++;
              session.set(null);
              return Promise.resolve();
            },
          },
        },
      ],
    });
    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(DemoStartComponent);
    fixture.detectChanges();
  }

  function text(): string {
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  beforeEach(() => {
    session.set(null);
    isDemo.set(false);
    startRejects = null;
    demoSettled = Promise.resolve();
  });

  it('a returning demo visitor is not mistaken for someone else while the demo ask is in flight', async () => {
    // The production failure: `ready` resolves with the stored demo session
    // before is_demo_user() has answered, so isDemo() still reads false.
    session.set({ user: { email: 'demo@itrippy.local' } });
    isDemo.set(false);
    let settle!: () => void;
    demoSettled = new Promise<void>((resolve) => (settle = resolve));

    build();
    await Promise.resolve();
    isDemo.set(true);
    settle();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).not.toContain("You're already signed in");
    expect(starts).toBe(0);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('starts the demo and lands on the dashboard', async () => {
    build();
    expect(text()).toContain('Setting up your demo');
    await fixture.whenStable();

    expect(starts).toBe(1);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('never replaces a real session silently — it asks', async () => {
    session.set({ user: { email: 'someone@example.com' } });
    build();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(starts).toBe(0);
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(text()).toContain("You're already signed in");
    expect(text()).toContain('someone@example.com');
    expect(fixture.nativeElement.querySelector('a[href="/dashboard"]')).not.toBeNull();
  });

  it('"sign out and try the demo" does exactly that, in that order', async () => {
    session.set({ user: { email: 'someone@example.com' } });
    build();
    await fixture.whenStable();
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(signOuts).toBe(1);
    expect(starts).toBe(1);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('an existing demo session just goes to the dashboard', async () => {
    session.set({ user: { email: 'demo@itrippy.local' } });
    isDemo.set(true);
    build();
    await fixture.whenStable();

    expect(starts).toBe(0);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });

  it('reads the daily ceiling (429) and a switched-off demo (503) as busy, with a way to an account', async () => {
    for (const status of [429, 503]) {
      startRejects = { name: 'FunctionsHttpError', message: 'x', context: { status } };
      TestBed.resetTestingModule();
      build();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(navigateByUrl).not.toHaveBeenCalled();
      expect(text()).withContext(String(status)).toContain('The demo is busy right now');
      expect(fixture.nativeElement.querySelector('a[href="/signup"]')).not.toBeNull();
    }
  });

  it('busy with signups closed (portfolio mode): no account offered, retry leads', async () => {
    startRejects = { name: 'FunctionsHttpError', message: 'x', context: { status: 429 } };
    build();
    TestBed.inject(SignupAvailability).set(false);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain('The demo is busy right now');
    expect(fixture.nativeElement.querySelector('a[href="/signup"]')).toBeNull();
    expect(text()).not.toContain('create your own account');

    const retry = (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    expect(retry.textContent).toContain('Try the demo again');
    const before = starts;
    retry.click();
    await fixture.whenStable();
    expect(starts).toBe(before + 1);
  });

  it('anything else is a failure with a retry that calls again', async () => {
    startRejects = new Error('network');
    build();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(text()).toContain("Couldn't start the demo");
    startRejects = null;
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(starts).toBe(2);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/dashboard');
  });
});
