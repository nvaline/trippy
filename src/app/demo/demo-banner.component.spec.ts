import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { DemoBannerComponent } from './demo-banner.component';
import { AuthService } from '../core/auth.service';
import { DemoService } from '../core/demo.service';
import { ThemeService } from '../core/theme.service';
import { SignupAvailability } from '../core/signup-availability';

/**
 * The banner is the standing fact of demo mode and the two ways out. It must
 * render nothing for everyone else, and its exit must reset the theme BEFORE
 * signing out — "theme doesn't persist" is this component's promise to keep.
 */
describe('DemoBannerComponent', () => {
  let fixture: ComponentFixture<DemoBannerComponent>;
  let demo: DemoService;
  let order: string[];
  let navigateByUrl: jasmine.Spy;

  function build(): void {
    order = [];
    TestBed.configureTestingModule({
      imports: [DemoBannerComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            signOut: () => {
              order.push('signOut');
              return Promise.resolve();
            },
          },
        },
        { provide: ThemeService, useValue: { clearForDemoExit: () => order.push('clearTheme') } },
      ],
    });
    demo = TestBed.inject(DemoService);
    navigateByUrl = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(DemoBannerComponent);
    fixture.detectChanges();
  }

  it('renders nothing unless the session is the demo', () => {
    build();
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBeNull();

    demo.set(true);
    fixture.detectChanges();
    const status = fixture.nativeElement.querySelector('[role="status"]') as HTMLElement;
    expect(status).not.toBeNull();
    expect(status.textContent).toContain('demo');
    expect(status.textContent).toContain('Nothing you do here is saved');
  });

  it('exit resets the theme, then signs out locally, then lands on the welcome screen', async () => {
    build();
    demo.set(true);
    fixture.detectChanges();

    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>);
    buttons.find((b) => b.textContent?.includes('Exit demo'))!.click();
    await fixture.whenStable();

    expect(order).toEqual(['clearTheme', 'signOut']);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/');
  });

  it('"create your account" leaves the same way and lands on signup', async () => {
    build();
    demo.set(true);
    fixture.detectChanges();

    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>);
    buttons.find((b) => b.textContent?.includes('Create your account'))!.click();
    await fixture.whenStable();

    expect(order).toEqual(['clearTheme', 'signOut']);
    expect(navigateByUrl).toHaveBeenCalledOnceWith('/signup');
  });

  it('withdraws "create your account" while signups are closed (portfolio mode), keeping exit', () => {
    build();
    TestBed.inject(SignupAvailability).set(false);
    demo.set(true);
    fixture.detectChanges();

    const labels = Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>).map(
      (b) => b.textContent?.trim(),
    );
    expect(labels).not.toContain('Create your account');
    expect(labels).toContain('Exit demo');
  });
});
