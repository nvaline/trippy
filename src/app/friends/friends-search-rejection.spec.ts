import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FriendsComponent } from './friends.component';
import { FriendsService } from './friends.service';
import { friendsServiceStub } from '../../testing/store-stubs';

/**
 * The friend search, submitted with something that is not a username.
 *
 * This form refuses differently from every other one in the app, and the
 * difference is deliberate: the RPC behind it requires an **exact** match
 * precisely so the user directory cannot be fished (see F-235 for what is
 * readable once you are signed in). So a partial or malformed query must not
 * become a request — and, just as importantly, must not render "No users
 * found.", which would answer a question the user did not get to ask.
 *
 * **It matched an email address until 2026-08-09.** Note the inversion below:
 * `dana@example.com` is now the *invalid* input and `dana` the valid one. That
 * is the whole point of the switch — matching a handle retires the oracle
 * ACCEPTED.md recorded, since guessing a public handle reveals nothing that
 * guessing a private address did.
 *
 * The refusal here is a *disabled button plus a hint* rather than a message
 * after the fact, which is the right shape for a query whose validity is
 * knowable as you type. These specs pin both halves, since removing either one
 * leaves a form that looks broken (a dead button with no explanation) or one
 * that lies (a "not found" for input never searched).
 */
describe('friend search — what happens when the query is refused', () => {
  let fixture: ComponentFixture<FriendsComponent>;
  let searched: string[];

  function input(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input[name="query"]');
  }

  function searchButton(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('form button[type="submit"]');
  }

  function type(value: string): void {
    const element = input();
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function text(): string {
    return fixture.nativeElement.textContent as string;
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    searched = [];

    await TestBed.configureTestingModule({
      imports: [FriendsComponent],
      providers: [
        provideRouter([]),
        {
          provide: FriendsService,
          useValue: friendsServiceStub({
            searchUsers: (query: string) => {
              searched.push(query);
              return Promise.resolve([]);
            },
          }),
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
  });

  it('offers no dead button on an empty query, and no unexplained one', () => {
    expect(searchButton().disabled).toBeTrue();
    // Empty is not an error — the user has not tried yet — so no hint either.
    expect(text()).not.toContain('Usernames are 3–30 characters');
  });

  it('explains why the button is dead once something has been typed', () => {
    // Two characters: under the 3-character floor the column enforces.
    type('da');

    expect(searchButton().disabled).toBeTrue();
    expect(text()).toContain('Usernames are 3–30 characters');
  });

  it('never searches an address, which is no longer what this matches', async () => {
    type('dana@example.com');
    await submit();

    expect(searched).toEqual([]);
  });

  it('does not answer "No users found." for a query it refused to run', async () => {
    // The failure this guards: rendering the empty-results state for input that
    // was never sent tells the user a handle does not exist when nothing was
    // checked. F-052 was this bug in its other direction — a failed search
    // rendering as "No users found."
    type('da');
    await submit();

    expect(text()).not.toContain('No users found.');
  });

  it('searches once the handle is long enough', async () => {
    type('dana');
    expect(searchButton().disabled).toBeFalse();

    await submit();

    expect(searched).toEqual(['dana']);
    expect(text()).toContain('No users found.');
  });

  it('trims before deciding, so a pasted handle with spaces still works', async () => {
    type('  dana  ');
    await submit();

    expect(searched).toEqual(['dana']);
  });

  it('lowercases, so someone typing Dana finds dana', async () => {
    // The stored form is lowercase-only, which is what makes this safe to do
    // silently rather than refusing the input.
    type('Dana');
    expect(searchButton().disabled).toBeFalse();

    await submit();

    expect(searched).toEqual(['dana']);
  });
});
