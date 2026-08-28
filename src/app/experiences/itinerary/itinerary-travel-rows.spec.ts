import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';
import { ItineraryItem } from '../../dashboard/experience';
import { TravelPlan } from '../travel/travel-board';

/**
 * Derived travel rows on the itinerary (Getting there, PR B).
 *
 * The share trigger has said "was added to the itinerary" since PR A; these
 * rows make it true. The properties worth pinning: they are DERIVED from
 * TravelPlansStore at render — never itinerary_items rows, so the calendar
 * feed (server-side, reads itinerary_items) and the RSVP machinery cannot
 * see them by construction; they interleave with real events on the agenda's
 * time rail; a blocked member's plan still renders (the blocks feature's
 * functional-data doctrine — hiding it would corrupt the group's picture of
 * who arrives when, the expenses-splits reasoning exactly); and a tap is a
 * door to the board, not a modal.
 */
describe('itinerary — derived travel rows (PR B)', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;
  let navigations: { commands: unknown[]; state: unknown }[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const maya = { id: 'maya', displayName: 'Maya', initials: 'MA', color: 'bg-rose-500', role: 'member' as const };

  function item(over: Partial<ItineraryItem> = {}): ItineraryItem {
    return {
      id: 'item-1',
      date: '2026-08-25',
      startTime: '08:00',
      endTime: '09:00',
      title: 'Breakfast',
      ownerId: 'me',
      private: false,
      attendees: [],
      sourceIdeaId: null,
      ...over,
    };
  }

  function plan(over: Partial<TravelPlan> = {}): TravelPlan {
    return {
      id: 'tp-1',
      userId: 'maya',
      kind: 'flight',
      direction: 'arrival',
      date: '2026-08-25',
      flightNumber: 'WN 220',
      airline: 'Southwest',
      originCode: 'LAX',
      originTime: '07:31',
      destCode: 'RNO',
      destTime: '09:48',
      arrivePlace: null,
      seatsOffered: null,
      shared: true,
      ...over,
    };
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';

  async function render(
    items: ItineraryItem[],
    plans: TravelPlan[],
    options: { view?: 'agenda' | 'calendar' } = {},
  ): Promise<void> {
    navigations = [];
    TestBed.resetTestingModule();
    // The tab persists its view mode per experience; seed rather than click
    // so each case starts where it means to.
    localStorage.setItem('trippy-itinerary-view-v1:exp-1', options.view ?? 'agenda');

    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        {
          provide: ItineraryStore,
          useValue: itineraryStoreStub({
            itineraryDays: signal([{ date: '2026-08-25', items }]),
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub({ plans: signal(plans), myUserId: signal('me') }) },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', name: 'Tahoe', startDate: '2026-08-25', endDate: '2026-08-25', members: [me, maya] },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : maya),
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: (commands: unknown[], extras?: { state?: unknown }) => {
              navigations.push({ commands, state: extras?.state });
              return Promise.resolve(true);
            },
          },
        },
        { provide: ActivatedRoute, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    localStorage.removeItem('trippy-itinerary-view-v1:exp-1');
  });

  it('interleaves travel rows with events on the agenda rail, by time', async () => {
    await render([item(), item({ id: 'item-2', startTime: '10:00', endTime: '11:00', title: 'Museum' })], [plan()]);

    const ordered = Array.from(host().querySelectorAll('[data-item-id], [data-travel-plan-id]')).map(
      (el) => el.getAttribute('data-item-id') ?? el.getAttribute('data-travel-plan-id'),
    );
    // 08:00 breakfast, 09:48 landing, 10:00 museum.
    expect(ordered).toEqual(['item-1', 'tp-1', 'item-2']);
    expect(text()).toContain('Maya lands');
    expect(text()).toContain('WN 220 from LAX');
  });

  it('renders travel rows even when the itinerary itself is empty — no false "Nothing planned yet"', async () => {
    await render([], [plan()]);

    expect(text()).not.toContain('Nothing planned yet');
    expect(host().querySelector('[data-travel-plan-id="tp-1"]')).not.toBeNull();
  });

  it('marks my own unshared plan "Only you" and a shared one not at all', async () => {
    await render([], [plan({ id: 'tp-mine', userId: 'me', shared: false }), plan({ id: 'tp-2', destTime: '11:00' })]);

    const mine = host().querySelector('[data-travel-plan-id="tp-mine"]')!;
    const theirs = host().querySelector('[data-travel-plan-id="tp-2"]')!;
    expect(mine.textContent).toContain('Only you');
    expect(theirs.textContent).not.toContain('Only you');
  });

  it('sinks a timeless drive to the end of the rail rather than inventing a time', async () => {
    await render(
      [item()],
      [plan({ id: 'tp-drive', kind: 'driving', flightNumber: null, originCode: null, originTime: null, destCode: null, destTime: null, arrivePlace: 'Home' })],
    );

    const ordered = Array.from(host().querySelectorAll('[data-item-id], [data-travel-plan-id]')).map(
      (el) => el.getAttribute('data-item-id') ?? el.getAttribute('data-travel-plan-id'),
    );
    expect(ordered).toEqual(['item-1', 'tp-drive']);
    expect(text()).toContain('Maya arrives by car');
  });

  it("still renders a blocked member's plan — the blocks feature's functional-data doctrine", async () => {
    // No BlocksService is consulted anywhere on this path, matching the
    // board and the expenses tab: a plan is coordination data the group
    // depends on, not social content. This spec exists so a future privacy
    // pass finds a decision here, not an oversight.
    await render([], [plan()]);

    expect(host().querySelector('[data-travel-plan-id="tp-1"]')).not.toBeNull();
  });

  it('a travel row tap opens the board with that chip selected', async () => {
    await render([], [plan()]);

    (host().querySelector('[data-travel-plan-id="tp-1"]') as HTMLButtonElement).click();
    expect(navigations.length).toBe(1);
    expect(navigations[0].commands).toEqual(['../getting-there']);
    expect(navigations[0].state).toEqual({ selectTravelChip: { direction: 'arrival', date: '2026-08-25' } });
  });

  it('places a marker chip on the calendar at the plan’s own moment', async () => {
    await render([item()], [plan()], { view: 'calendar' });

    const marker = host().querySelector('[data-travel-plan-id="tp-1"]') as HTMLElement;
    expect(marker).not.toBeNull();
    expect(marker.textContent).toContain('9:48 AM');
    expect(marker.textContent).toContain('Maya lands');
    // Items start at 08:00, travel at 09:48 → the rail starts at 7, and the
    // marker sits (9.8 − 7) rows down.
    expect(parseFloat(marker.style.top)).toBeCloseTo((9 + 48 / 60 - 7) * 56, 1);
  });

  it('widens the calendar’s hour rail to reach an off-hours landing', async () => {
    await render([item()], [plan({ destTime: '06:00' })], { view: 'calendar' });

    // Without the widening the rail starts at 7 (items only) and a 6 AM
    // landing renders above the grid's top edge.
    expect(text()).toContain('5A');
    const marker = host().querySelector('[data-travel-plan-id="tp-1"]') as HTMLElement;
    expect(parseFloat(marker.style.top)).toBeGreaterThanOrEqual(0);
  });

  it('keeps a timeless plan off the calendar grid — a marker needs a moment', async () => {
    await render(
      [item()],
      [plan({ id: 'tp-drive', kind: 'driving', flightNumber: null, originCode: null, originTime: null, destCode: null, destTime: null, arrivePlace: null })],
      { view: 'calendar' },
    );

    expect(host().querySelector('[data-travel-plan-id="tp-drive"]')).toBeNull();
  });
});
