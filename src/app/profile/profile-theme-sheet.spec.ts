import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { ThemeService, type ThemePreference } from '../core/theme.service';

/**
 * The theme picker (design 8b): a full-height sheet of live-preview swatches,
 * replacing the four plain buttons. Applying is still exactly
 * `themeService.setPreference()` — this file proves the sheet calls the real,
 * unchanged service, not that it reimplements theme persistence.
 */
describe('profile — the theme sheet', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let preference: ReturnType<typeof signal<ThemePreference>>;
  let setPreference: jasmine.Spy;

  function openThemeRow(): void {
    const button = Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      (b as HTMLButtonElement).textContent?.includes('Theme'),
    ) as HTMLButtonElement;
    button.click();
    fixture.detectChanges();
  }

  function swatches(): HTMLButtonElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="radio"]'));
  }

  function swatchFor(label: string): HTMLButtonElement {
    return swatches().find((b) => b.textContent?.includes(label))!;
  }

  async function setup(initial: ThemePreference = 'system'): Promise<void> {
    preference = signal<ThemePreference>(initial);
    setPreference = jasmine.createSpy('setPreference').and.callFake((next: ThemePreference) => preference.set(next));

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'user@example.com' } }),
            profile: signal({ id: 'u1', display_name: 'Real Name', avatar_url: null, theme_preference: 'system' }),
            updateProfile: () => Promise.resolve(),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'u1', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: '', last_name: '' }),
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        { provide: ThemeService, useValue: { preference, setPreference } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('opens with a radiogroup of four swatches, one checked', async () => {
    await setup('dark');
    openThemeRow();

    expect(fixture.nativeElement.querySelector('[role="radiogroup"]')).not.toBeNull();
    expect(swatches().length).toBe(4);
    expect(swatchFor('Dark').getAttribute('aria-checked')).toBe('true');
    expect(swatchFor('Light').getAttribute('aria-checked')).toBe('false');
  });

  it('tapping a swatch calls the real theme service and moves the checked state', async () => {
    await setup('system');
    openThemeRow();

    swatchFor('Trippy').click();
    fixture.detectChanges();

    expect(setPreference).toHaveBeenCalledWith('trippy');
    expect(swatchFor('Trippy').getAttribute('aria-checked')).toBe('true');
    expect(swatchFor('System').getAttribute('aria-checked')).toBe('false');
  });

  it('stays open after a tap, so options can keep being browsed', async () => {
    await setup('system');
    openThemeRow();

    swatchFor('Dark').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[appModal]')).not.toBeNull();
  });

  it('the Appearance row reflects the current preference', async () => {
    await setup('dark');

    expect(fixture.nativeElement.textContent).toContain('Dark');
  });
});
