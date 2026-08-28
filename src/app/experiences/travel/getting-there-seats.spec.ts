import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { GettingThereTabComponent } from './getting-there-tab.component';
import { TravelPlansStore, TravelPlanInput, TravelNudge } from './travel-plans.store';
import { ExperienceContext } from '../shell/experience-context';
import { travelPlansStoreStub } from '../../../testing/store-stubs';
import { TravelPlan, TravelSeatClaim } from './travel-board';

/**
 * Seats and nudges (Getting there, PR C) — the client half of RPCs that
 * shipped dormant in PR A's migration.
 *
 * The states worth pinning: exactly ONE seat state renders per driving row
 * (mine → release, open → grab with the live count, full → information, not
 * a disabled button — F-106: there is nothing this viewer can do about a
 * full car); the driver's own card counts riders by name; the nudge button
 * settles to a visible "Nudged ✓" per member per TRAVEL DAY (the unique
 * constraint's client mirror — anyone's nudge counts); and the sheet's new
 * seats field reaches the write for a drive and never for a flight.
 */
describe('getting there — seats and nudges (PR C)', () => {
  let fixture: ComponentFixture<GettingThereTabComponent>;
  let claimed: string[];
  let released: string[];
  let nudged: { recipientId: string; travelDate: string }[];
  let saved: TravelPlanInput[];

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
      airline: null,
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

  function drive(overrides: Partial<TravelPlan> = {}): TravelPlan {
    return plan({
      id: 'd-maya',
      userId: 'maya',
      kind: 'driving',
      flightNumber: null,
      originCode: null,
      originTime: null,
      destCode: null,
      destTime: '14:00',
      arrivePlace: 'Reno airport',
      seatsOffered: 2,
      ...overrides,
    });
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const button = (label: string) =>
    (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent!.trim().startsWith(label),
    );

  async function setup(
    plans: TravelPlan[],
    claims: TravelSeatClaim[] = [],
    nudges: TravelNudge[] = [],
  ): Promise<void> {
    claimed = [];
    released = [];
    nudged = [];
    saved = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [GettingThereTabComponent],
      providers: [
        {
          provide: TravelPlansStore,
          useValue: travelPlansStoreStub({
            plans: signal(plans),
            claims: signal(claims),
            nudges: signal(nudges),
            myUserId: signal('me'),
            claimSeat: (planId: string) => {
              claimed.push(planId);
              return Promise.resolve(true);
            },
            releaseSeat: (planId: string) => {
              released.push(planId);
              return Promise.resolve(true);
            },
            nudge: (recipientId: string, travelDate: string) => {
              nudged.push({ recipientId, travelDate });
              return Promise.resolve(true);
            },
            savePlan: (input: TravelPlanInput) => {
              saved.push(input);
              return Promise.resolve(true);
            },
          }),
        },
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

  it('offers "Grab a seat" with the live count on an open drive', async () => {
    await setup([drive()], [{ id: 'c1', planId: 'd-maya', userId: 'jake' }]);

    const grab = button('Grab a seat')!;
    expect(grab).toBeDefined();
    expect(grab.textContent).toContain('1 left');

    grab.click();
    await fixture.whenStable();
    expect(claimed).toEqual(['d-maya']);
  });

  it('renders MY claim as riding-along with a release, never a second grab', async () => {
    await setup([drive()], [{ id: 'c1', planId: 'd-maya', userId: 'me' }]);

    expect(button('Grab a seat')).toBeUndefined();
    const release = button("You're riding along")!;
    expect(release).toBeDefined();

    release.click();
    await fixture.whenStable();
    expect(released).toEqual(['d-maya']);
  });

  it('renders a full car as information, not a disabled button (F-106)', async () => {
    await setup(
      [drive()],
      [
        { id: 'c1', planId: 'd-maya', userId: 'jake' },
        { id: 'c2', planId: 'd-maya', userId: 'sana' },
      ],
    );

    expect(button('Grab a seat')).toBeUndefined();
    expect(text()).toContain("Car's full");
  });

  it('offers no seat UI on a flight row', async () => {
    await setup([plan({ id: 'p-maya', userId: 'maya' })]);

    expect(button('Grab a seat')).toBeUndefined();
    expect(text()).not.toContain("Car's full");
  });

  it("counts riders by name on the driver's own pinned card", async () => {
    await setup([drive({ id: 'd-mine', userId: 'me' })], [{ id: 'c1', planId: 'd-mine', userId: 'maya' }]);

    expect(text()).toContain('1 of 2 seats taken · Maya');
  });

  it('nudges a member for the SELECTED chip’s day, and settles to Nudged ✓', async () => {
    // Nobody but me has a plan: both Maya and Jake are unshared for the
    // arrival day; Jake was already nudged for it — by anyone, which counts.
    await setup([plan()], [], [{ recipientId: 'jake', travelDate: '2026-08-14' }]);

    const nudgeMaya = button('Nudge Maya')!;
    expect(nudgeMaya).toBeDefined();
    const nudgedJake = button('Nudged Jake ✓')!;
    expect(nudgedJake).toBeDefined();
    expect(nudgedJake.disabled).toBeTrue();

    nudgeMaya.click();
    await fixture.whenStable();
    expect(nudged).toEqual([{ recipientId: 'maya', travelDate: '2026-08-14' }]);
  });

  it('a nudge for ANOTHER day does not settle this chip’s button', async () => {
    await setup([plan()], [], [{ recipientId: 'maya', travelDate: '2026-08-17' }]);

    expect(button('Nudge Maya')).toBeDefined();
    expect(button('Nudged Maya ✓')).toBeUndefined();
  });

  it('the sheet writes the seats offer for a drive and null for a flight', async () => {
    await setup([]);

    // Open the sheet, switch to driving, offer 3 seats. whenStable between
    // renders: NgModel registers on a microtask after the pass that created
    // the input, and an event dispatched before that is silently dropped —
    // the chat composer's documented lesson.
    (host().querySelector('button[aria-label="Add your travel plan"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    button('Driving')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const seats = host().querySelector('#travel-seats') as HTMLSelectElement;
    seats.value = '3';
    seats.dispatchEvent(new Event('change'));
    const time = host().querySelector('#travel-drive-time') as HTMLInputElement;
    time.value = '14:00';
    time.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    host().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    expect(saved.length).toBe(1);
    expect(saved[0].seatsOffered).toBe(3);

    // The same field means nothing to a flight — kind wins over a stale value.
    fixture.detectChanges();
    (host().querySelector('button[aria-label="Add your travel plan"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    button('Driving')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const seats2 = host().querySelector('#travel-seats') as HTMLSelectElement;
    seats2.value = '2';
    seats2.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    button('Flying')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    for (const [id, value] of [
      ['travel-origin', 'SFO'],
      ['travel-origin-time', '09:05'],
      ['travel-dest', 'RNO'],
      ['travel-dest-time', '10:22'],
    ] as const) {
      const input = host().querySelector(`#${id}`) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    host().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();

    expect(saved.length).toBe(2);
    expect(saved[1].seatsOffered).toBeNull();
  });
});
