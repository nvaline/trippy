import { BlocksService } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The name-editor sheet (design 10a): first/last/display name, and the
 * dirty-flag auto-suggest between them.
 *
 * The dirty flag is driven by exactly one mechanism: `displayName.valueChanges`.
 * Every programmatic write to that control — the sheet's own open-time seed,
 * the auto-suggest effect, and the "Use First Last" chip — passes
 * `{emitEvent:false}`, so only genuine typing ever sets it. The tests below
 * that assert dirty stays *false* through the seed and the suggestion are the
 * ones a dropped `{emitEvent:false}` would turn red — that is the mutation
 * this file exists to catch.
 */
describe('profile — the name editor sheet', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let updateProfile: jasmine.Spy;

  function open(): void {
    (Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) =>
        (b as HTMLButtonElement).textContent?.includes('Real Name') ||
        (b as HTMLButtonElement).textContent?.includes('user@example.com'),
    ) as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function sheet(): HTMLElement | null {
    return fixture.nativeElement.querySelector('[appModal]');
  }

  function messages(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('[appModal] form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function setup(
    names: { first_name: string; last_name: string } = { first_name: 'Real', last_name: 'Name' },
    displayName = 'Real Name',
  ): Promise<void> {
    updateProfile = jasmine.createSpy('updateProfile').and.resolveTo(undefined);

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
            profile: signal({ id: 'u1', display_name: displayName, avatar_url: null, theme_preference: 'system' }),
            updateProfile,
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'u1', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve(names),
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        {
          provide: ThemeService,
          useValue: { preference: signal('system'), setPreference: () => undefined },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('seeds first, last and display name from what is currently loaded', async () => {
    await setup();
    open();

    expect(field('sheetFirstName').value).toBe('Real');
    expect(field('sheetLastName').value).toBe('Name');
    expect(field('sheetDisplayName').value).toBe('Real Name');
  });

  it('follows first/last into a live suggestion until the display name is customized', async () => {
    // Blank display name, so it starts equal to suggestion("", "") = "" —
    // genuinely "still following", not dirty from the moment the sheet opens.
    await setup({ first_name: '', last_name: '' }, '');
    open();

    type('sheetFirstName', 'Ada');
    expect(field('sheetDisplayName').value).toBe('Ada');

    type('sheetLastName', 'Lovelace');
    expect(field('sheetDisplayName').value).toBe('Ada Lovelace');
  });

  it('stops following once the display name is typed directly', async () => {
    await setup({ first_name: '', last_name: '' }, '');
    open();

    type('sheetDisplayName', 'Lex');
    type('sheetFirstName', 'Ada');
    type('sheetLastName', 'Lovelace');

    expect(field('sheetDisplayName').value).toBe('Lex');
  });

  it('does not count the sheet opening itself as customizing the display name', async () => {
    // The seed patches displayName too (to whatever the profile currently
    // holds) — if that write were not suppressed, it would look identical to
    // the user having typed it, and auto-suggest would never activate.
    await setup({ first_name: '', last_name: '' }, '');
    open();

    // Still following: typing first/last (with displayName untouched by the
    // user, still holding whatever the seed put there) should update it.
    type('sheetFirstName', 'Ada');
    expect(field('sheetDisplayName').value).toBe('Ada');
  });

  it('the "Use First Last" chip fills the display name and stops following', async () => {
    await setup();
    open();
    // Break auto-follow first — while it's still active, typing first/last
    // would already fill displayName to match, and the chip only shows when
    // the two differ.
    type('sheetDisplayName', 'Something else');
    type('sheetFirstName', 'Ada');
    type('sheetLastName', 'Lovelace');

    const chip = Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      (b as HTMLButtonElement).textContent?.includes('Use "Ada Lovelace"'),
    ) as HTMLButtonElement;
    expect(chip).withContext('chip only shows once first+last differ from the current display value').toBeDefined();
    chip.click();
    fixture.detectChanges();

    expect(field('sheetDisplayName').value).toBe('Ada Lovelace');

    // And it stays put even if first/last change again afterward — using the
    // chip opts out of auto-following the same as typing would have.
    type('sheetFirstName', 'Grace');
    expect(field('sheetDisplayName').value).toBe('Ada Lovelace');
  });

  it('recomputes dirty fresh on reopen rather than remembering the last session', async () => {
    await setup();
    open();
    // Customize it, then close without saving.
    type('sheetDisplayName', 'Something else entirely');
    (Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent?.trim() === 'Cancel',
    ) as HTMLButtonElement).click();
    fixture.detectChanges();

    // Reopen: the sheet reseeds from the still-unsaved-to server "Real Name",
    // which equals suggestion("Real", "Name") — so this open should NOT be
    // dirty, even though a previous open once was.
    open();
    type('sheetFirstName', 'Ada');
    expect(field('sheetDisplayName').value)
      .withContext('a stale dirty flag from the last open would have blocked this')
      .toBe('Ada Name');
  });

  it('requires a first name but not a last name', async () => {
    await setup();
    open();
    type('sheetFirstName', '');
    type('sheetDisplayName', 'Something');
    await submit();

    expect(updateProfile).not.toHaveBeenCalled();
    expect(messages()).toContain('Enter your first name.');

    type('sheetFirstName', 'Ada');
    type('sheetLastName', '');
    await submit();

    expect(updateProfile).toHaveBeenCalled();
  });

  it('rejects a blank display name without losing what else was typed', async () => {
    await setup();
    open();
    type('sheetFirstName', 'Ada');
    type('sheetLastName', 'Lovelace');
    type('sheetDisplayName', '');
    await submit();

    expect(updateProfile).not.toHaveBeenCalled();
    expect(messages()).toContain('Give yourself a display name.');
    expect(field('sheetFirstName').value).toBe('Ada');
    expect(field('sheetLastName').value).toBe('Lovelace');
    expect(sheet()).not.toBeNull();
  });

  it('saves and closes on success', async () => {
    await setup();
    open();
    type('sheetDisplayName', 'Lex');
    await submit();

    expect(updateProfile).toHaveBeenCalledWith(
      jasmine.objectContaining({ display_name: 'Lex', first_name: 'Real', last_name: 'Name' }),
    );
    expect(sheet()).toBeNull();
  });

  it('keeps the sheet open with the typed values when the save is rejected', async () => {
    await setup();
    updateProfile.and.rejectWith(new Error('offline'));
    open();
    type('sheetDisplayName', 'Lex');
    await submit();

    expect(sheet()).not.toBeNull();
    expect(field('sheetDisplayName').value).toBe('Lex');
    expect(messages().length).toBeGreaterThan(0);
  });

  it('refuses to save before names have loaded, rather than sending blanks', async () => {
    let resolveNames!: (value: { first_name: string; last_name: string } | null) => void;
    updateProfile = jasmine.createSpy('updateProfile').and.resolveTo(undefined);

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
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'u1', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => new Promise((resolve) => (resolveNames = resolve)),
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
        { provide: ThemeService, useValue: { preference: signal('system'), setPreference: () => undefined } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    // Deliberately not awaiting whenStable() — loadOwnNames() is still in flight.
    open();
    type('sheetFirstName', 'Ada');
    type('sheetDisplayName', 'Ada');
    await submit();

    expect(updateProfile).not.toHaveBeenCalled();
    expect(messages().some((m) => m.toLowerCase().includes('loading'))).toBeTrue();

    resolveNames({ first_name: 'Real', last_name: 'Name' });
  });
});
