import { BlocksService, type BlockedUser } from '../friends/blocks.service';
import { blocksServiceStub, pushServiceStub } from '../../testing/store-stubs';
import { PushService } from '../core/push.service';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';

/**
 * The blocked-people sheet, and the row that opens it.
 *
 * The list itself had **no coverage at all** while it sat inline on the profile
 * page — not the Unblock button, not the empty state, not the failed-write
 * message. Collapsing it into a row makes that worse rather than better,
 * because the row now answers "how many" from a screen that no longer shows
 * the list: a wrong summary is invisible where a wrong list was not.
 *
 * So the assertions that matter most here are about what the row says when the
 * app does not actually know the answer.
 */
describe('profile — the blocked sheet', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let blocked: WritableSignal<BlockedUser[]>;
  let loading: WritableSignal<boolean>;
  let loadFailed: WritableSignal<boolean>;
  let unblock: jasmine.Spy;
  let load: jasmine.Spy;
  let refresh: jasmine.Spy;

  function person(id: string, displayName: string): BlockedUser {
    return { id, displayName, initials: displayName.slice(0, 2).toUpperCase(), color: 'bg-indigo-500', blockedAt: new Date() };
  }

  function button(text: string): HTMLButtonElement | undefined {
    return (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes(text),
    );
  }

  /** The Security row, found by its title rather than its subtitle — the subtitle is under test. */
  function blockedRow(): HTMLButtonElement {
    return (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.querySelector('p')?.textContent?.trim() === 'Blocked',
    )!;
  }

  function rowSubtitle(): string {
    return blockedRow().querySelectorAll('p')[1].textContent!.trim();
  }

  function openSheet(): void {
    blockedRow().click();
    fixture.detectChanges();
  }

  const text = () => fixture.nativeElement.textContent as string;

  beforeEach(async () => {
    blocked = signal<BlockedUser[]>([]);
    loading = signal(false);
    loadFailed = signal(false);
    unblock = jasmine.createSpy('unblock').and.resolveTo(undefined);
    load = jasmine.createSpy('load').and.resolveTo(undefined);
    refresh = jasmine.createSpy('refresh');

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        { provide: PushService, useValue: pushServiceStub() },
        {
          provide: BlocksService,
          useValue: blocksServiceStub({ blocked, loading, loadFailed, unblock, load, refresh }),
        },
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'me@example.com' } }),
            profile: signal({ display_name: 'Dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null, zelle_handle: null }),
            loadOwnNames: () => Promise.resolve({ first_name: 'Real', last_name: 'Name' }),
            updateProfile: () => Promise.resolve(),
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
  });

  it('keeps no blocked list on the profile page itself', () => {
    blocked.set([person('u1', 'Alex')]);
    fixture.detectChanges();

    // The row is all that shows; the names live behind it.
    expect(text()).not.toContain('Alex');
    expect(text()).toContain('Blocked');
  });

  it('counts on the row, in words that match the number', () => {
    expect(rowSubtitle()).toBe('Nobody blocked');

    blocked.set([person('u1', 'Alex')]);
    fixture.detectChanges();
    expect(rowSubtitle()).toBe('1 person');

    blocked.set([person('u1', 'Alex'), person('u2', 'Blair')]);
    fixture.detectChanges();
    expect(rowSubtitle()).toBe('2 people');
  });

  it('never reports an unread list as empty', () => {
    // The one wrong answer available here. BlocksService keeps its previous
    // list on a failed refresh rather than emptying it, so an empty signal is
    // not evidence of an empty list (F-218, F-229).
    loading.set(true);
    fixture.detectChanges();
    expect(rowSubtitle()).toBe('Checking…');

    loading.set(false);
    loadFailed.set(true);
    fixture.detectChanges();
    expect(rowSubtitle()).toBe("Couldn't load this list");
  });

  it('opens the sheet and re-reads, so a block placed elsewhere shows', () => {
    blocked.set([person('u1', 'Alex')]);
    fixture.detectChanges();
    // The page entry in the constructor already refreshed once, so a bare
    // toHaveBeenCalled() here is satisfied by a call the sheet did not make —
    // it stays green with openBlockedSheet's refresh deleted. Measure the
    // press, not the lifetime.
    refresh.calls.reset();

    openSheet();

    const dialog = fixture.nativeElement.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(text()).toContain('Alex');
    expect(refresh).toHaveBeenCalled();
  });

  it('unblocks the person whose row was pressed', () => {
    blocked.set([person('u1', 'Alex'), person('u2', 'Blair')]);
    fixture.detectChanges();
    openSheet();

    (fixture.nativeElement.querySelector('button[aria-label="Unblock Blair"]') as HTMLButtonElement).click();

    expect(unblock).toHaveBeenCalledWith('u2');
  });

  it('says why an unblock failed, and keeps the person listed', async () => {
    unblock.and.rejectWith({ code: '42501' });
    blocked.set([person('u1', 'Alex')]);
    fixture.detectChanges();
    openSheet();

    (fixture.nativeElement.querySelector('button[aria-label="Unblock Alex"]') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
    // Still blocked, still shown — a refusal must not look like it worked.
    expect(text()).toContain('Alex');
  });

  it('offers a retry when the list could not be read, and does not claim it is empty', () => {
    loadFailed.set(true);
    fixture.detectChanges();
    openSheet();

    expect(text()).toContain("Couldn't load your blocked list");
    expect(text()).not.toContain("You haven't blocked anyone.");

    button('Try again')!.click();
    // load(), not refresh() — the gate would swallow a press made within its
    // window, which is exactly when a user presses it.
    expect(load).toHaveBeenCalled();
  });

  it('explains what a block does whether or not anyone is blocked', () => {
    openSheet();
    expect(text()).toContain('shared expenses are unaffected');

    fixture.nativeElement.querySelector('[aria-label="Back"]').click();
    blocked.set([person('u1', 'Alex')]);
    fixture.detectChanges();
    openSheet();

    // It used to appear only in the empty state — the one case where nobody
    // needs to know what blocking does.
    expect(text()).toContain('shared expenses are unaffected');
  });

  it('closes on Escape through the shared modal contract', async () => {
    openSheet();

    fixture.nativeElement
      .querySelector('[role="dialog"]')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });
});
