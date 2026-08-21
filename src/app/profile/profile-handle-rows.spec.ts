import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService, type PaymentHandleRow } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The payment-handles card (design 10b): Set/Not-set rows with per-row,
 * autosave-on-blur editing — no global Save button, and only one row open
 * at a time.
 */
describe('profile — payment handle rows', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let updateProfile: jasmine.Spy;
  let handles: PaymentHandleRow;

  /** Stable regardless of display vs. edit state — the edit state's field
   *  label is a <label>, not the <p> the display state uses, so text lookup
   *  alone breaks the moment a row opens for editing. */
  function row(provider: 'venmo' | 'cashapp' | 'paypal' | 'zelle'): HTMLElement {
    return fixture.nativeElement.querySelector(`[data-provider="${provider}"]`);
  }

  function buttonIn(el: HTMLElement, text: string): HTMLButtonElement {
    return Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
  }

  function draftInput(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input[type="text"][id^="handle-"]');
  }

  async function setup(overrides: Partial<PaymentHandleRow> = {}): Promise<void> {
    updateProfile = jasmine.createSpy('updateProfile').and.resolveTo(undefined);
    handles = { id: 'u1', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null, ...overrides };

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
            updateProfile,
            loadOwnPaymentHandles: () => Promise.resolve(handles),
            loadOwnNames: () => Promise.resolve({ first_name: '', last_name: '' }),
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        { provide: ThemeService, useValue: { preference: signal('system'), setPreference: () => undefined } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows Not-set with an Add pill when nothing is published', async () => {
    await setup();

    const venmo = row('venmo');
    expect(venmo.textContent).toContain("Not set");
    expect(buttonIn(venmo, 'Add')).toBeDefined();
    expect(buttonIn(venmo, 'Edit')).toBeUndefined();
  });

  it('shows the handle with an Edit action when set', async () => {
    await setup({ venmo_handle: '@ada-rides' });

    const venmo = row('venmo');
    expect(venmo.textContent).toContain('@ada-rides');
    expect(buttonIn(venmo, 'Edit')).toBeDefined();
    expect(buttonIn(venmo, 'Add')).toBeUndefined();
  });

  it('says "checked" until first and last name are both known, then "matches"', async () => {
    await setup({ venmo_handle: '@ada-rides' });
    expect(row('venmo').textContent).toContain('checked');
    expect(row('venmo').textContent).not.toContain('matches');
  });

  it('shows "matches First Last" once real names are set', async () => {
    updateProfile = jasmine.createSpy('updateProfile').and.resolveTo(undefined);
    handles = { id: 'u1', venmo_handle: '@ada-rides', cashapp_handle: null, paypal_handle: null, zelle_handle: null };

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
            updateProfile,
            loadOwnPaymentHandles: () => Promise.resolve(handles),
            loadOwnNames: () => Promise.resolve({ first_name: 'Ada', last_name: 'Lovelace' }),
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        { provide: ThemeService, useValue: { preference: signal('system'), setPreference: () => undefined } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(row('venmo').textContent).toContain('matches Ada Lovelace');
  });

  it('opens exactly one row at a time', async () => {
    await setup();

    buttonIn(row('venmo'), 'Add').click();
    fixture.detectChanges();
    expect(draftInput()).toBeDefined();

    // Opening Cash App while Venmo's editor is open closes Venmo's, not both.
    buttonIn(row('cashapp'), 'Add').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelectorAll('input[type="text"][id^="handle-"]').length).toBe(1);
  });

  it('autosaves on blur', async () => {
    await setup();
    buttonIn(row('venmo'), 'Add').click();
    fixture.detectChanges();

    const input = draftInput();
    input.value = '@ada-rides';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(updateProfile).toHaveBeenCalledWith({ venmo_handle: '@ada-rides' });
    expect(draftInput()).withContext('the row collapses back on a successful save').toBeNull();
    expect(row('venmo').textContent).toContain('@ada-rides');
  });

  it('an invalid value keeps the row open with its error and does not save', async () => {
    await setup();
    buttonIn(row('venmo'), 'Add').click();
    fixture.detectChanges();

    const input = draftInput();
    input.value = 'has spaces';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(updateProfile).not.toHaveBeenCalled();
    expect(draftInput()).withContext('stays open').not.toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('a rejected save keeps the row open with the typed value', async () => {
    await setup();
    updateProfile.and.rejectWith(new Error('offline'));
    buttonIn(row('venmo'), 'Add').click();
    fixture.detectChanges();

    const input = draftInput();
    input.value = '@ada-rides';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(draftInput()).not.toBeNull();
    expect(draftInput().value).toBe('@ada-rides');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save");
  });

  it("Zelle's editor has no verification link, only its privacy caption", async () => {
    await setup();
    buttonIn(row('zelle'), 'Add').click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('a[href*="zelle"]')).toBeNull();
    expect(row('zelle').textContent).toContain('Anyone on a trip with you can see this');
  });

  it('a save on one row never touches another', async () => {
    await setup({ cashapp_handle: '$existing' });
    buttonIn(row('venmo'), 'Add').click();
    fixture.detectChanges();
    const input = draftInput();
    input.value = '@ada-rides';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(updateProfile).toHaveBeenCalledWith({ venmo_handle: '@ada-rides' });
    expect(updateProfile.calls.mostRecent().args[0]).not.toEqual(jasmine.objectContaining({ cashapp_handle: jasmine.anything() }));
    expect(row('cashapp').textContent).toContain('$existing');
  });
});
