import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { GettingThereTabComponent } from './getting-there-tab.component';
import { TravelPlansStore, TravelPlanInput } from './travel-plans.store';
import { ExperienceContext } from '../shell/experience-context';
import { travelPlansStoreStub } from '../../../testing/store-stubs';
import { TravelPlan } from './travel-board';

/**
 * The board's router-state entry points (PR B): a chat travel card hands this
 * tab a destination the way the create form hands the trip page `openInvite`.
 * `selectTravelChip` selects the card's chip; `openTravelSheet` additionally
 * opens the add sheet preset to that day — and the DIRECTION it saves is the
 * preset's, fixed at open time, not whatever chip happens to resolve. Both
 * are cleared with replaceState, because history.state survives a reload in
 * some browsers and a reload must not re-open a sheet nobody just asked for.
 */
describe('getting there — router-state entry', () => {
  let fixture: ComponentFixture<GettingThereTabComponent>;
  let saved: TravelPlanInput[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const maya = { id: 'maya', displayName: 'Maya', initials: 'MA', color: 'bg-rose-500', role: 'member' as const };

  function plan(over: Partial<TravelPlan> = {}): TravelPlan {
    return {
      id: 'tp-1',
      userId: 'maya',
      kind: 'flight',
      direction: 'departure',
      date: '2026-08-17',
      flightNumber: 'WN 220',
      airline: null,
      originCode: 'RNO',
      originTime: '11:00',
      destCode: 'LAX',
      destTime: '12:30',
      arrivePlace: null,
      seatsOffered: null,
      shared: true,
      ...over,
    };
  }

  const host = () => fixture.nativeElement as HTMLElement;

  async function render(state: object, plans: TravelPlan[] = []): Promise<void> {
    saved = [];
    TestBed.resetTestingModule();
    history.replaceState(state, '');

    await TestBed.configureTestingModule({
      imports: [GettingThereTabComponent],
      providers: [
        {
          provide: TravelPlansStore,
          useValue: travelPlansStoreStub({
            plans: signal(plans),
            myUserId: signal('me'),
            savePlan: (input: TravelPlanInput) => {
              saved.push(input);
              return Promise.resolve(true);
            },
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'e1', name: 'Tahoe', startDate: '2026-08-14', endDate: '2026-08-17', members: [me, maya] },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : maya),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GettingThereTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  afterEach(() => {
    history.replaceState({}, '');
  });

  it('selectTravelChip lands with the card’s chip selected and no sheet', async () => {
    await render({ selectTravelChip: { direction: 'departure', date: '2026-08-17' } }, [plan()]);

    const leaving = (Array.from(host().querySelectorAll('button[aria-pressed]')) as HTMLButtonElement[]).find(
      (chip) => chip.textContent!.includes('Leaving'),
    )!;
    expect(leaving.getAttribute('aria-pressed')).toBe('true');
    expect(host().querySelector('form')).toBeNull();
    expect(history.state?.selectTravelChip).withContext('consumed, so a reload does not replay it').toBeUndefined();
  });

  it('openTravelSheet opens the sheet on that day and saves with that DIRECTION', async () => {
    // A MID-TRIP day with no plans loaded yet, deliberately: no chip exists
    // for departure:2026-08-15, so a sheet that read its direction from the
    // resolved chip (PR A's shape) would fall back to the first chip's
    // 'arrival'. Only the preset can carry the truth here.
    await render({ openTravelSheet: { direction: 'departure', date: '2026-08-15' } });

    const dateField = host().querySelector('#travel-date') as HTMLInputElement;
    expect(dateField.value).toBe('2026-08-15');
    expect(history.state?.openTravelSheet).toBeUndefined();

    // Save a valid flight and assert the preset direction survived to the
    // write — the sheet must not fall back to the first chip's 'arrival'.
    for (const [id, value] of [
      ['travel-origin', 'RNO'],
      ['travel-origin-time', '11:05'],
      ['travel-dest', 'LAX'],
      ['travel-dest-time', '12:40'],
    ] as const) {
      const input = host().querySelector(`#${id}`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    host().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(saved.length).toBe(1);
    expect(saved[0].direction).toBe('departure');
    expect(saved[0].date).toBe('2026-08-15');
  });
});
