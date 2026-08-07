import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from '../itinerary.store';
import { ExperienceContext } from '../experience-context';
import { ExperienceMember } from '../../dashboard/experience';

/**
 * What the add-event form does with an entry it refuses.
 *
 * The bug this exists to prevent: the form submitted with
 * `addItem(); itemForm.resetForm()`, and `addItem()` rejected an untitled entry
 * by returning early. The reset ran anyway — so submitting without a title
 * emptied the title, both times and the private checkbox, left the modal open,
 * and said nothing about why. The one message that did exist ("End time must be
 * after the start time") described inputs the same reset had just blanked.
 *
 * These are rendering tests on purpose, twice over. A class-only test of
 * `addItem()` passes against the broken code, because nothing about the class
 * was wrong; and what a user loses here is the *typed values*, which only the
 * DOM holds. Same family as `chat-composer.spec.ts`, whose form carried the
 * identical pattern.
 */
describe('itinerary add-event form', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;
  let added: unknown[][];

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500' };

  function modal(): HTMLElement | null {
    return fixture.nativeElement.querySelector('[appModal]');
  }

  function field(name: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`[name="${name}"]`);
  }

  /** Type the way a user does, so ngModel picks it up. */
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

  /**
   * Awaited because ngModel writes a field's initial value on a microtask, so
   * the seeded `08:00` is not in the DOM at the end of the click's own change
   * detection.
   */
  async function openAddForm(): Promise<void> {
    (fixture.nativeElement.querySelector('button[aria-label="Add event"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function submit(): void {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    added = [];

    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        {
          provide: ItineraryStore,
          useValue: {
            refresh: jasmine.createSpy('refresh'),
            notifications: signal([]),
            dismissNotification: jasmine.createSpy('dismissNotification'),
            itineraryError: signal<string | null>(null),
            itineraryLoading: signal(false),
            myPendingInvites: signal([]),
            myPendingAttendee: () => null,
            respondToInvite: jasmine.createSpy('respondToInvite'),
            isResponding: () => false,
            itineraryDays: signal([{ date: '2026-08-10', items: [] }]),
            creatingItem: signal(false),
            openItem: jasmine.createSpy('openItem'),
            addItem: (...args: unknown[]) => added.push(args),
          },
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me] },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
    await openAddForm();
  });

  it('keeps the times the user set when the title is missing', () => {
    type('startTime', '14:00');
    type('endTime', '16:30');
    submit();

    // The whole complaint: under resetForm() these came back blank.
    expect(field('startTime').value).toBe('14:00');
    expect(field('endTime').value).toBe('16:30');
    expect(added).toEqual([]);
  });

  it('says what is missing instead of failing silently', () => {
    submit();

    expect(errors()).toContain('Give the event a title.');
    expect(modal()).not.toBeNull();
  });

  it('points the title input at its own message', () => {
    submit();

    const title = field('title');
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(title.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Give the event a title.',
    );
  });

  it('reports the title and the times together, not one submit at a time', () => {
    type('startTime', '14:00');
    type('endTime', '13:00');
    submit();

    expect(errors()).toEqual(['Give the event a title.', 'End time must be after the start time.']);
  });

  it('keeps the end time visible beside the message that describes it', () => {
    type('title', 'Dinner');
    type('endTime', '07:00');
    submit();

    expect(errors()).toEqual(['End time must be after the start time.']);
    expect(field('endTime').value).toBe('07:00');
    expect(field('title').value).toBe('Dinner');
  });

  it('treats a cleared start time as incomplete rather than 08:00', () => {
    type('title', 'Dinner');
    type('startTime', '');
    submit();

    expect(errors()).toEqual(['Set a start time.']);
    expect(added).toEqual([]);
  });

  it('clears a stale message once the entry is fixed', () => {
    submit();
    expect(errors().length).toBe(1);

    type('title', 'Dinner');
    submit();

    expect(errors()).toEqual([]);
  });

  it('still creates the event, and closes the form, when the entry is complete', () => {
    type('title', 'Dinner');
    type('startTime', '19:00');
    type('endTime', '21:00');
    submit();

    expect(added).toEqual([['2026-08-10', '19:00', '21:00', 'Dinner', false, []]]);
    expect(modal()).toBeNull();
  });

  it('reopens on a clean form after a successful add', async () => {
    type('title', 'Dinner');
    submit();

    await openAddForm();

    expect(field('title').value).toBe('');
    expect(field('startTime').value).toBe('08:00');
    expect(errors()).toEqual([]);
  });
});
