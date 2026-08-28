import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { signal } from '@angular/core';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceMember } from '../../dashboard/experience';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The agenda/calendar toggle (design 7a/7b).
 *
 * Persisted per experience, versioned like the member-filter key it replaces
 * (`trippy-itinerary-filter-v2:{id}`, now deleted) — same reasoning: a later
 * change in what the stored string means must not be misread under the old
 * meaning.
 */
describe('ItineraryTabComponent — the agenda/calendar toggle', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const STORAGE_KEY = 'trippy-itinerary-view-v1:exp-1';

  async function setup(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        {
          provide: ItineraryStore,
          useValue: itineraryStoreStub({ itineraryDays: signal([{ date: '2026-08-10', items: [] }]) }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me], startDate: '2026-08-10', endDate: '2026-08-12' },
            isMe: (m: { id: string }) => m.id === 'me',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function toggleButton(label: string): HTMLButtonElement {
    return fixture.nativeElement.querySelector(`button[aria-label="${label}"]`);
  }

  function isCalendarRendered(): boolean {
    return fixture.nativeElement.querySelector('[data-day-column]') !== null;
  }

  beforeEach(() => localStorage.removeItem(STORAGE_KEY));
  afterEach(() => localStorage.removeItem(STORAGE_KEY));

  it('opens on the agenda view by default', async () => {
    await setup();

    expect(toggleButton('Agenda view').getAttribute('aria-pressed')).toBe('true');
    expect(toggleButton('Calendar view').getAttribute('aria-pressed')).toBe('false');
    expect(isCalendarRendered()).toBe(false);
  });

  it('switches to the calendar view on tap, and back', async () => {
    await setup();

    toggleButton('Calendar view').click();
    fixture.detectChanges();
    expect(toggleButton('Calendar view').getAttribute('aria-pressed')).toBe('true');
    expect(isCalendarRendered()).toBe(true);

    toggleButton('Agenda view').click();
    fixture.detectChanges();
    expect(toggleButton('Agenda view').getAttribute('aria-pressed')).toBe('true');
    expect(isCalendarRendered()).toBe(false);
  });

  it('persists the choice per experience and restores it on the next mount', async () => {
    await setup();

    toggleButton('Calendar view').click();
    fixture.detectChanges();
    expect(localStorage.getItem(STORAGE_KEY)).toBe('calendar');

    // A fresh mount, as if the user navigated away and back, should open
    // where they left it rather than resetting to the default.
    fixture.destroy();
    TestBed.resetTestingModule();
    await setup();
    expect(toggleButton('Calendar view').getAttribute('aria-pressed')).toBe('true');
  });

  it('falls back to agenda on a corrupt or unrecognised stored value', async () => {
    localStorage.setItem(STORAGE_KEY, 'not-a-real-view');

    await setup();

    expect(toggleButton('Agenda view').getAttribute('aria-pressed')).toBe('true');
  });
});
