import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { GettingThereTabComponent } from './getting-there-tab.component';
import { TravelPlansStore } from './travel-plans.store';
import { ExperienceContext } from '../shell/experience-context';
import { travelPlansStoreStub } from '../../../testing/store-stubs';
import { TravelPlan } from './travel-board';

/**
 * The "Getting there" board (design 12a): what the template renders from the
 * pure derivations pinned in travel-board.spec.ts.
 *
 * The assertions that matter most are the ROLE ones: the viewer's own plan is
 * pinned and never repeated in the list, the FAB withdraws exactly when there
 * is nothing left to add (F-106), and a privately-saved plan renders its
 * "Only you" marker — the row that proves the share toggle's off state is a
 * fact and not a dead switch.
 */
describe('getting there — the board', () => {
  let fixture: ComponentFixture<GettingThereTabComponent>;
  let plans: ReturnType<typeof signal<TravelPlan[]>>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const maya = { id: 'maya', displayName: 'Maya', initials: 'MA', color: 'bg-rose-500', role: 'member' as const };
  const jake = { id: 'jake', displayName: 'Jake', initials: 'JA', color: 'bg-teal-700', role: 'member' as const };

  function plan(overrides: Partial<TravelPlan> = {}): TravelPlan {
    return {
      id: 'p-' + (overrides.userId ?? 'me'),
      userId: 'me',
      kind: 'flight',
      direction: 'arrival',
      date: '2026-08-14',
      flightNumber: 'UA 1482',
      airline: 'United',
      originCode: 'SFO',
      originTime: '09:05',
      destCode: 'RNO',
      destTime: '10:22',
      arrivePlace: null,
      seatsOffered: null,
      shared: true,
      ...overrides,
    };
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const fab = () => host().querySelector('button[aria-label="Add your travel plan"]');
  const orderRows = () =>
    Array.from(host().querySelectorAll('ul[aria-label="Travel order"] > li')) as HTMLElement[];

  async function setup(initial: TravelPlan[]): Promise<void> {
    plans = signal<TravelPlan[]>(initial);

    await TestBed.configureTestingModule({
      imports: [GettingThereTabComponent],
      providers: [
        { provide: TravelPlansStore, useValue: travelPlansStoreStub({ plans, myUserId: signal('me') }) },
        {
          provide: ExperienceContext,
          useValue: {
            experience: {
              id: 'e1',
              name: 'Tahoe',
              startDate: '2026-08-14',
              endDate: '2026-08-17',
              members: [me, maya, jake],
            },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => [me, maya, jake].find((m) => m.id === id) ?? me,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GettingThereTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('offers the trip boundaries as chips even before anyone shares', async () => {
    await setup([]);

    const chips = Array.from(host().querySelectorAll('button[aria-pressed]')) as HTMLElement[];
    const labels = chips.map((chip) => chip.textContent!.trim());
    expect(labels.some((label) => label.startsWith('Arriving'))).toBeTrue();
    expect(labels.some((label) => label.startsWith('Leaving'))).toBeTrue();
    expect(text()).toContain("You haven't shared yours yet");
  });

  it('pins my plan with route and countdown, and keeps me out of the landing list', async () => {
    await setup([plan(), plan({ userId: 'maya', destTime: '09:48', flightNumber: 'WN 220', originCode: 'LAX' })]);

    expect(text()).toContain('Your flight');
    expect(text()).toContain('SFO');
    expect(text()).toContain('RNO');
    // The landing list holds everyone ELSE — the pinned card is my row.
    expect(orderRows().length).toBe(1);
    expect(orderRows()[0].textContent).toContain('Maya');
  });

  it('orders the list by landing time with the relative-to-you note', async () => {
    await setup([
      plan(),
      plan({ userId: 'jake', destTime: '10:15', flightNumber: 'AS 3391', originCode: 'SEA' }),
      plan({ userId: 'maya', destTime: '09:48', flightNumber: 'WN 220', originCode: 'LAX' }),
    ]);

    const rows = orderRows();
    expect(rows[0].textContent).toContain('Maya');
    expect(rows[0].textContent).toContain('34 min before you');
    expect(rows[1].textContent).toContain('Jake');
    expect(rows[1].textContent).toContain('lands with you');
  });

  it('marks a private plan "Only you" — the share toggle’s off state is visible fact', async () => {
    await setup([plan({ shared: false })]);

    expect(text()).toContain('Only you');
  });

  it('renders a driving member dimmed with their arrival estimate', async () => {
    await setup([
      plan(),
      plan({
        userId: 'jake',
        kind: 'driving',
        flightNumber: null,
        originCode: null,
        originTime: null,
        destCode: null,
        destTime: '14:00',
        arrivePlace: 'Reno airport',
      }),
    ]);

    const row = orderRows()[0];
    expect(row.classList).toContain('opacity-75');
    expect(row.textContent).toContain('driving');
    expect(row.textContent).toContain('Arrives ~2:00 PM');
    expect(row.textContent).toContain('from Reno airport');
  });

  it('lists who has not shared for this day, without me in it', async () => {
    await setup([plan()]);

    expect(text()).toContain("Maya, Jake haven't shared travel plans yet");
  });

  it('withdraws the FAB only when every travel day already has my plan (F-106)', async () => {
    await setup([plan()]);
    expect(fab()).withContext('the departure day is still uncovered').not.toBeNull();

    plans.set([plan(), plan({ id: 'p-dep', direction: 'departure', date: '2026-08-17' })]);
    fixture.detectChanges();
    expect(fab()).withContext('nothing left to add — edit goes through the pinned card').toBeNull();
  });

  it('switching chips re-derives the whole board', async () => {
    await setup([
      plan(),
      plan({ id: 'p-dep', userId: 'maya', direction: 'departure', date: '2026-08-17', originTime: '11:00', destTime: '12:30' }),
    ]);

    const leaving = (Array.from(host().querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[]).find(
      (chip) => chip.textContent!.includes('Leaving'),
    )!;
    leaving.click();
    fixture.detectChanges();

    expect(text()).toContain('Takeoff order');
    expect(orderRows()[0].textContent).toContain('Maya');
    // My arrival plan does not cover the departure day.
    expect(text()).toContain("You haven't shared yours yet");
  });
});
