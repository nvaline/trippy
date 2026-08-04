import { Injectable, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { clearOnUserChange } from './user-scoped';

/**
 * Root singletons outlive the user (F-153). Under magic link an in-tab account
 * switch meant a whole email round trip and effectively never happened;
 * password sign-in makes it ordinary, and then one account's trips and friend
 * list render for the next.
 *
 * The two things that must both hold: it fires on a real change, and it stays
 * quiet otherwise — a clear that fires at construction would re-fetch on every
 * cold start, which is F-126's complaint in a new place.
 */
describe('clearOnUserChange', () => {
  let userId: ReturnType<typeof signal<string | null>>;
  let cleared: (string | null)[];

  @Injectable()
  class Consumer {
    constructor() {
      clearOnUserChange((next) => cleared.push(next));
    }
  }

  function build(initial: string | null): Consumer {
    userId = signal<string | null>(initial);
    cleared = [];
    TestBed.configureTestingModule({
      providers: [Consumer, { provide: AuthService, useValue: { userId } }],
    });
    const consumer = TestBed.inject(Consumer);
    TestBed.tick();
    return consumer;
  }

  it('does not clear at construction, however the effect is first scheduled', () => {
    build('user-a');
    expect(cleared).toEqual([]);
  });

  it('clears when the user changes, and reports who it changed to', () => {
    build('user-a');

    userId.set('user-b');
    TestBed.tick();

    expect(cleared).toEqual(['user-b']);
  });

  it('clears on sign-out, passing null so the caller can skip a doomed fetch', () => {
    build('user-a');

    userId.set(null);
    TestBed.tick();

    expect(cleared).toEqual([null]);
  });

  it('stays quiet when the same user is re-emitted', () => {
    // A token refresh re-emits the session; the user has not changed and
    // dropping the cache would be a redundant round trip.
    build('user-a');

    userId.set('user-a');
    TestBed.tick();
    userId.set('user-a');
    TestBed.tick();

    expect(cleared).toEqual([]);
  });

  it('handles a service constructed before auth resolves', () => {
    // userId() is null until getSession settles. That first transition to a
    // real id is a change, and clearing an empty cache is harmless — what
    // matters is that it does not then clear again for the same user.
    build(null);

    userId.set('user-a');
    TestBed.tick();
    userId.set('user-a');
    TestBed.tick();

    expect(cleared).toEqual(['user-a']);
  });
});
