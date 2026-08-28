import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { IdeasTabComponent } from './ideas-tab.component';
import { IdeasStore } from './ideas.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { Idea } from '../../dashboard/experience';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The ideas tab's two forms, submitted in states they refuse.
 *
 * The schedule-an-idea form is F-239's twin: it carried the identical
 * `…; ideaItinForm.resetForm()` submit under a comment reading "See
 * ItineraryTabComponent.addItem", so a rejected entry was wiped rather than
 * explained. That it was written by copying the broken one, comment and all, is
 * why the guard in `scripts/form-contract.test.mjs` scans every template rather
 * than trusting a per-site spec.
 *
 * The suggest-an-idea composer is here for the opposite reason: it is the third
 * `resetForm()` site and it was *not* broken — `addIdea()` clears its own field
 * — so these specs pin the behaviour that made removing the reset safe.
 */
describe('ideas tab — what happens when the entry is refused', () => {
  let fixture: ComponentFixture<IdeasTabComponent>;
  let scheduled: unknown[][];
  let suggested: string[];
  let addIdeaResult: boolean;
  let days: ReturnType<typeof signal<string[]>>;

  const author = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const idea: Idea = { id: 'idea-1', text: 'Ramen at Ichiran', suggestedById: author.id, votes: [] };

  function form(name: 'schedule' | 'suggest'): HTMLFormElement {
    const forms = Array.from(fixture.nativeElement.querySelectorAll('form')) as HTMLFormElement[];
    // The schedule form only exists while a card is expanded; the composer is
    // always last on the page.
    return name === 'suggest' ? forms[forms.length - 1] : forms[0];
  }

  function field(name: string): HTMLInputElement | HTMLSelectElement {
    return fixture.nativeElement.querySelector(`[name="${name}"]`);
  }

  function type(name: string, value: string): void {
    const element = field(name);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function errors(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  function submit(which: 'schedule' | 'suggest'): void {
    form(which).dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  /** Expand the "Add to itinerary" form on the one idea card. */
  async function openScheduleForm(): Promise<void> {
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
    buttons.find((b) => b.textContent!.includes('Add to itinerary'))!.click();
    fixture.detectChanges();
    // ngModel writes a field's initial value on a microtask (see
    // itinerary-add-form.spec.ts) — without this the seeded day and times are
    // not yet in the DOM.
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    scheduled = [];
    suggested = [];
    addIdeaResult = true;
    days = signal<string[]>(['2026-08-10', '2026-08-11']);

    await TestBed.configureTestingModule({
      imports: [IdeasTabComponent],
      providers: [
        {
          provide: IdeasStore,
          useValue: {
            refresh: jasmine.createSpy('refresh'),
            sortedIdeas: signal([idea]),
            ideasError: signal<string | null>(null),
            ideasLoading: signal(false),
            deleteIdeaError: signal<string | null>(null),
            addingIdea: signal(false),
            hasVoted: () => false,
            isVoting: () => false,
            isDeletingIdea: () => false,
            toggleVote: jasmine.createSpy('toggleVote'),
            deleteIdea: () => Promise.resolve(),
            itineraryItemIdForIdea: () => null,
            addIdea: (text: string) => {
              suggested.push(text);
              return Promise.resolve(addIdeaResult);
            },
            addIdeaToItinerary: (...args: unknown[]) => scheduled.push(args),
          },
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        {
          provide: ExperienceContext,
          useValue: { days, isMe: (m: { id: string }) => m.id === 'me', resolveAuthor: () => author },
        },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(IdeasTabComponent);
    fixture.detectChanges();
  });

  describe('schedule an idea', () => {
    it('keeps the times when the entry is refused', async () => {
      await openScheduleForm();
      type('startTime', '14:00');
      type('endTime', '13:00');
      submit('schedule');

      expect(errors()).toEqual(['End time must be after the start time.']);
      // The reset used to blank exactly the two inputs the message describes.
      expect(field('startTime').value).toBe('14:00');
      expect(field('endTime').value).toBe('13:00');
      expect(scheduled).toEqual([]);
    });

    it('says a day is needed rather than bailing silently', async () => {
      // The experience has no days — the select renders empty and the date is
      // ''. Before the fix this hit a bare `return` and the user saw the form
      // blank itself with no message at all.
      days.set([]);
      fixture.detectChanges();
      await openScheduleForm();
      submit('schedule');

      expect(errors()).toEqual(['Pick a day for this idea.']);
      expect(scheduled).toEqual([]);
    });

    it('treats a cleared start time as incomplete rather than 08:00', async () => {
      await openScheduleForm();
      type('startTime', '');
      submit('schedule');

      expect(errors()).toEqual(['Set a start time.']);
      expect(scheduled).toEqual([]);
    });

    it('schedules the idea, and closes the form, when the entry is complete', async () => {
      await openScheduleForm();
      type('startTime', '19:00');
      type('endTime', '21:00');
      submit('schedule');

      expect(scheduled).toEqual([[idea, '2026-08-10', '19:00', '21:00', false]]);
      expect(errors()).toEqual([]);
    });

    it('drops a stale message when the form is cancelled and reopened', async () => {
      await openScheduleForm();
      type('endTime', '07:00');
      submit('schedule');
      expect(errors().length).toBe(1);

      const cancel = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
        (b) => (b as HTMLButtonElement).textContent!.trim() === 'Cancel',
      ) as HTMLButtonElement;
      cancel.click();
      fixture.detectChanges();
      await openScheduleForm();

      expect(errors()).toEqual([]);
    });
  });

  describe('suggest an idea', () => {
    it('cannot be submitted empty through the UI', () => {
      const send = form('suggest').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(send.disabled).toBeTrue();

      send.click();
      fixture.detectChanges();

      expect(suggested).toEqual([]);
    });

    it('leaves the empty check to the store rather than duplicating it', () => {
      // Dispatching `submit` directly bypasses the browser's implicit-submission
      // rule — a disabled default button blocks Enter — so this is not a path a
      // user has. It records *where the guard lives*: the component clears its
      // field and hands the text on, and `IdeasStore.addIdea` returns early on
      // an empty body, so nothing reaches the database. Written down because
      // the previous line looks like a missing check until you follow it.
      submit('suggest');

      expect(suggested).toEqual(['']);
    });

    it('keeps the composer usable after an empty submit', () => {
      // The `resetForm()` this composer used to carry set the bound model to
      // null and the old plain-field binding had to guard against it with
      // `?.`. The field is a signal now (F-156) and never null, but the claim
      // stands: nothing throws, and the button stays in the disabled state an
      // empty composer deserves.
      expect(() => submit('suggest')).not.toThrow();

      const send = form('suggest').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(send.disabled).toBeTrue();
    });

    it('posts a real suggestion and clears the field', async () => {
      type('newIdeaText', 'Onsen day');
      submit('suggest');
      await fixture.whenStable();
      fixture.detectChanges();

      expect(suggested).toEqual(['Onsen day']);
      expect((field('newIdeaText') as HTMLInputElement).value).toBe('');
    });

    it('restores the text when the post fails, instead of discarding it', async () => {
      // Chat and photo comments both restore theirs; ideas discarded it, which
      // paired an error saying "Try again" with nothing left to retry (F-156).
      addIdeaResult = false;
      type('newIdeaText', 'Onsen day');
      submit('suggest');
      await fixture.whenStable();
      fixture.detectChanges();
      // One more drain: submit()'s own detectChanges rendered the cleared
      // field, and NgModel writes a CHANGED bound value back to the DOM on a
      // microtask after the detectChanges that noticed it.
      await fixture.whenStable();

      expect(suggested).toEqual(['Onsen day']);
      expect((field('newIdeaText') as HTMLInputElement).value).toBe('Onsen day');
    });
  });
});
