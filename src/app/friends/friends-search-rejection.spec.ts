import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FriendsComponent } from './friends.component';
import { FriendsService } from './friends.service';

/**
 * The friend search, submitted with something that is not an email address.
 *
 * This form refuses differently from every other one in the app, and the
 * difference is deliberate: the RPC behind it requires an **exact** email match
 * precisely so the user directory cannot be fished (see F-235 for what is
 * readable once you are signed in). So a partial or malformed query must not
 * become a request — and, just as importantly, must not render "No users
 * found.", which would answer a question the user did not get to ask.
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
          useValue: {
            friends: signal([]),
            incomingRequests: signal([]),
            outgoingRequests: signal([]),
            // Added by F-154: the page reports load failures and re-reads on
            // entry, both of which the service now owns.
            loading: signal(false),
            loadFailed: signal(false),
            load: () => Promise.resolve(),
            refresh: () => undefined,
            searchUsers: (query: string) => {
              searched.push(query);
              return Promise.resolve([]);
            },
            sendRequest: jasmine.createSpy('sendRequest'),
            acceptRequest: jasmine.createSpy('acceptRequest'),
            declineRequest: jasmine.createSpy('declineRequest'),
            cancelRequest: jasmine.createSpy('cancelRequest'),
            removeFriend: jasmine.createSpy('removeFriend'),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(FriendsComponent);
    fixture.detectChanges();
  });

  it('offers no dead button on an empty query, and no unexplained one', () => {
    expect(searchButton().disabled).toBeTrue();
    // Empty is not an error — the user has not tried yet — so no hint either.
    expect(text()).not.toContain('Enter a valid, complete email address.');
  });

  it('explains why the button is dead once something has been typed', () => {
    type('dana');

    expect(searchButton().disabled).toBeTrue();
    expect(text()).toContain('Enter a valid, complete email address.');
  });

  it('never searches a partial address', async () => {
    type('dana@example');
    await submit();

    expect(searched).toEqual([]);
  });

  it('does not answer "No users found." for a query it refused to run', async () => {
    // The failure this guards: rendering the empty-results state for input that
    // was never sent tells the user an address does not exist when nothing was
    // checked. F-052 was this bug in its other direction — a failed search
    // rendering as "No users found."
    type('dana@example');
    await submit();

    expect(text()).not.toContain('No users found.');
  });

  it('searches once the address is complete', async () => {
    type('dana@example.com');
    expect(searchButton().disabled).toBeFalse();

    await submit();

    expect(searched).toEqual(['dana@example.com']);
    expect(text()).toContain('No users found.');
  });

  it('trims before deciding, so a pasted address with spaces still works', async () => {
    type('  dana@example.com  ');
    await submit();

    expect(searched).toEqual(['dana@example.com']);
  });
});
