import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ProfileComponent } from './profile.component';
import { AuthService } from '../core/auth.service';
import { describeWriteError } from '../core/supabase-error';

/**
 * Choosing a username, and being told when you cannot have it.
 *
 * The handle is set here rather than at signup, and that is a safety
 * requirement rather than a preference: `handle_new_user` derives a
 * guaranteed-free name because a unique violation *inside that trigger* aborts
 * the `auth.users` insert and answers 500 on account creation (F-161,
 * measured). A name typed at signup could therefore silently become "dana2"
 * with nothing able to tell the user. Here, a collision is a visible,
 * correctable error — which only works if the error actually says so.
 */
describe('the username field', () => {
  let fixture: ComponentFixture<ProfileComponent>;
  let saved: unknown[];
  let rejectWith: unknown = null;

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function text(): string {
    return fixture.nativeElement.textContent as string;
  }

  beforeEach(async () => {
    saved = [];
    rejectWith = null;

    await TestBed.configureTestingModule({
      imports: [ProfileComponent],
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: {
            session: signal({ user: { email: 'me@example.com' } }),
            profile: signal({ display_name: 'Dana', username: 'dana', avatar_url: null }),
            loadOwnPaymentHandles: () =>
              Promise.resolve({ id: 'me', venmo_handle: null, cashapp_handle: null, paypal_handle: null }),
            updateProfile: (input: unknown) => {
              if (rejectWith) return Promise.reject(rejectWith);
              saved.push(input);
              return Promise.resolve();
            },
            signOut: () => Promise.resolve(),
            changePassword: () => Promise.resolve(),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ProfileComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('refuses a handle the column would refuse, before a round trip', async () => {
    // The database is the enforcement — a rule enforced only in TypeScript is
    // not enforced — but matching the constraint here means the user is told
    // which rule they broke instead of watching a save fail.
    type('username', 'da');
    await submit();

    expect(saved).toEqual([]);
    expect(text()).toContain('Usernames are 3–30 characters');
  });

  it('refuses characters the column has no room for', async () => {
    type('username', 'dana rivera!');
    await submit();

    expect(saved).toEqual([]);
  });

  it('lowercases on the way out, so typing Dana is not an error', async () => {
    // The column is lowercase-only so that the stored form is the canonical
    // form; refusing "Dana" would be pedantry about a rule the user cannot see.
    type('username', 'Dana_R');
    await submit();

    expect(saved).toEqual([jasmine.objectContaining({ username: 'dana_r' })]);
  });

  it('says the handle is taken, rather than "try again"', async () => {
    // Retrying is the one thing that cannot work here, which is the same
    // reasoning F-122 applied to a dead session.
    rejectWith = {
      code: '23505',
      message: 'duplicate key value violates unique constraint "profiles_username_key"',
    };
    type('username', 'taken');
    await submit();

    expect(text()).toContain('That username is taken');
  });
});

/**
 * The narrowing that makes the message above safe.
 *
 * `describeWriteError` is shared by every write in the app, and 23505 is
 * reachable from more than one of them — a friend request already sent, an
 * invite that already exists. Matching the bare code would answer "that
 * username is taken" to someone adding a friend twice.
 */
describe('describeWriteError and unique violations', () => {
  const FALLBACK = "Couldn't save. Try again.";
  const pgError = (code: string, message: string) => ({ code, message });

  it('names the username only for the username index', () => {
    expect(
      describeWriteError(
        pgError('23505', 'duplicate key value violates unique constraint "profiles_username_key"'),
        FALLBACK,
      ),
    ).toContain('That username is taken');
  });

  it('leaves every other unique violation to the caller’s own message', () => {
    expect(
      describeWriteError(
        pgError('23505', 'duplicate key value violates unique constraint "friendships_pair_key"'),
        FALLBACK,
      ),
    ).toBe(FALLBACK);
  });
});
