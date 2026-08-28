import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { ExperienceContext } from './experience-context';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceService } from '../../dashboard/experience.service';
import { Experience } from '../../dashboard/experience';
import { describeWriteError, isMissingRowError } from '../../core/supabase-error';

/**
 * Noticing that the experience was deleted out from under the page (F-115).
 *
 * The measured symptom: 22 seconds after another member deleted the trip, the
 * page still rendered the title, both member avatars, the chat history and an
 * expenses tab reading "You owe $4.00" with live settle-up buttons — for an
 * experience that returned `[]` from every query. Every action failed, each
 * with copy that said the problem was transient. The server behaved correctly
 * throughout; the client turned a permanent condition into an infinite retry
 * loop.
 *
 * The design being pinned here is **verify, don't infer**. `rowGoneAt` is a
 * hint keyed on HTTP status, because the fetch wrapper cannot read the SQLSTATE
 * out of the body without consuming it — so nothing is believed until the list
 * has been re-read. That asymmetry (a false positive costs one GET) is what
 * makes it safe to key on status at all, and it is the first thing these specs
 * check.
 */
describe('ExperienceContext — the experience is deleted while the page is open', () => {
  let context: ExperienceContext;
  let rowGoneAt: ReturnType<typeof signal<number>>;
  let experiences: ReturnType<typeof signal<Experience[]>>;
  let loadFailed: ReturnType<typeof signal<boolean>>;
  let loadCount: number;

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const }],
    startDate: '2026-08-10',
    endDate: '2026-08-12',
  } as unknown as Experience;

  /** What the server will report on the next re-read. */
  let stillThere: boolean;

  function setup(): void {
    rowGoneAt = signal(0);
    experiences = signal<Experience[]>([experience]);
    loadFailed = signal(false);
    loadCount = 0;
    stillThere = true;

    TestBed.configureTestingModule({
      providers: [
        ExperienceContext,
        { provide: SupabaseService, useValue: { rowGoneAt } },
        {
          provide: ExperienceService,
          useValue: {
            experiences,
            loadFailed,
            getById: (id: string) => experiences().find((e) => e.id === id),
            load: async () => {
              loadCount += 1;
              experiences.set(stillThere ? [experience] : []);
            },
          },
        },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map([['id', 'exp-1']]) as never } },
        },
      ],
    });

    context = TestBed.inject(ExperienceContext);
    TestBed.tick();
  }

  /** Fire the hint and let the effect's async verification settle. */
  async function signalRowGone(): Promise<void> {
    rowGoneAt.update((n) => n + 1);
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();
  }

  beforeEach(() => setup());

  it('starts believing the experience exists, so the checks below mean something', () => {
    expect(context.experience).toBeTruthy();
    expect(context.deleted()).toBeFalse();
  });

  it('verifies against the server rather than trusting the hint', async () => {
    // The write failed, but the experience is fine — a unique violation, a
    // permission check on someone else's row. Nothing must change on screen.
    stillThere = true;
    await signalRowGone();

    expect(loadCount).withContext('the hint must trigger a re-read').toBe(1);
    expect(context.deleted()).toBeFalse();
    expect(context.experience).toBeTruthy();
  });

  it('falls into the deleted state once the re-read confirms it is gone', async () => {
    stillThere = false;
    await signalRowGone();

    expect(context.deleted()).toBeTrue();
    // And the live getter now returns nothing, which is what makes the shell's
    // existing terminal branch take over without any further wiring.
    expect(context.experience).toBeUndefined();
  });

  it('does not call a failed re-read a deletion', async () => {
    // A dropped connection empties the list too. Calling that "deleted" is the
    // confident lie F-063 was filed for, in a new place.
    stillThere = false;
    loadFailed.set(true);
    await signalRowGone();

    expect(context.deleted()).toBeFalse();
  });

  it('collapses a burst of failures into one re-read', async () => {
    // A doomed page fires several writes; each fails. Without the in-flight
    // guard that is one GET per failure — and a re-read that itself 403s would
    // bump the very counter it is reacting to.
    stillThere = true;
    rowGoneAt.update((n) => n + 1);
    rowGoneAt.update((n) => n + 1);
    rowGoneAt.update((n) => n + 1);
    TestBed.tick();
    await Promise.resolve();
    await Promise.resolve();
    TestBed.tick();

    expect(loadCount).toBeLessThanOrEqual(1);
  });

  it('stops asking once it knows', async () => {
    stillThere = false;
    await signalRowGone();
    const after = loadCount;

    await signalRowGone();

    expect(context.deleted()).toBeTrue();
    expect(loadCount).withContext('nothing to re-verify once it is settled').toBe(after);
  });
});

/**
 * The copy half of F-115: every failed action said the problem was transient.
 */
describe('describeWriteError — a write against something that is gone', () => {
  it('recognises the two codes a deleted parent produces', () => {
    // 23503: a comment whose photo has been deleted. 42501: RLS refusing every
    // policy at once, which is what a deleted experience looks like from the
    // client once the membership rows go with it.
    expect(isMissingRowError({ code: '23503' })).toBeTrue();
    expect(isMissingRowError({ code: '42501' })).toBeTrue();
  });

  it('does not send the user back to a button that cannot work', () => {
    const message = describeWriteError({ code: '23503' }, "Couldn't post your comment. Try again.");

    expect(message).not.toContain('Try again');
    expect(message).toContain('no longer available');
  });

  it('leaves ordinary failures with the caller’s own message', () => {
    // A dropped connection is transient, and "Try again" is the right thing to
    // say about it. Widening this would be the opposite defect.
    expect(isMissingRowError({ code: '08006' })).toBeFalse();
    expect(describeWriteError({ code: '08006' }, 'Try again.')).toBe('Try again.');
    expect(describeWriteError(new Error('network'), 'Try again.')).toBe('Try again.');
  });

  it('still reports a dead session as a dead session', () => {
    // 401 is checked first and must stay that way: "sign in again" is
    // actionable, "someone deleted it" is not.
    expect(describeWriteError({ status: 401 }, 'Try again.')).toContain('sign in again');
  });
});
