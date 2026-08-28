import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore, TravelPlanInput } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
import { TravelPlan } from '../travel/travel-board';
import {
  experienceChatStoreStub,
  itineraryStoreStub,
  timelinePhotoStoreStub,
  travelPlansStoreStub,
} from '../../../testing/store-stubs';

/**
 * Chat travel cards (Getting there, PR B).
 *
 * The share trigger's system line has claimed "X's flight was added to the
 * itinerary" since PR A; these specs pin the card that makes the line
 * tappable. The load-bearing behaviours: the card keys on `travelPlanId` and
 * resolves from TravelPlansStore (no per-card fetch); an UNRESOLVED plan —
 * removed, or no longer shared — falls back to the line's own text rather
 * than a broken card; and both footer actions withdraw once my own plan
 * covers that direction+day, because offering an add the unique constraint
 * will refuse is a dead affordance (F-106).
 */
describe('chat travel cards (PR B)', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let saved: TravelPlanInput[];
  let navigations: { commands: unknown[]; state: unknown }[];
  let refreshCalls: number;
  let plans: ReturnType<typeof signal<TravelPlan[]>>;
  let actionError: ReturnType<typeof signal<string | null>>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };
  const maya: ExperienceMember = { id: 'maya', displayName: 'Maya', initials: 'MA', color: 'bg-rose-500', role: 'member' };

  function travelMessage(over: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'm1',
      authorId: null,
      text: "Maya's flight was added to the itinerary · Tue, Aug 25",
      createdAt: new Date('2026-08-21T09:00:00Z'),
      itineraryItemId: null,
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: 'tp-1',
      deletedById: null,
      deletedAt: null,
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
  const button = (label: string) =>
    (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent!.trim().startsWith(label),
    );

  async function render(message: ChatMessage, initialPlans: TravelPlan[]): Promise<void> {
    saved = [];
    navigations = [];
    refreshCalls = 0;
    plans = signal<TravelPlan[]>(initialPlans);
    actionError = signal<string | null>(null);
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({ messages: signal([message]) }),
        },
        {
          provide: TravelPlansStore,
          useValue: travelPlansStoreStub({
            plans,
            actionError,
            myUserId: signal('me'),
            refresh: () => {
              refreshCalls++;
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
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [me, maya] },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : maya),
            isOrganiser: () => false,
          },
        },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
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

    fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('renders a resolved travel line as a card, read from the plan rather than the text', async () => {
    await render(travelMessage(), [plan()]);

    expect(text()).toContain("Maya's flight");
    expect(text()).toContain('WN 220 from LAX');
    expect(text()).toContain('lands 9:48 AM');
    // The card, not the pill: the system line's own sentence is not shown.
    expect(text()).not.toContain('was added to the itinerary');
  });

  it('falls back to the system line when the plan no longer resolves', async () => {
    await render(travelMessage(), []);

    expect(text()).toContain("Maya's flight was added to the itinerary");
    expect(button('Add yours')).withContext('no actions on a plan that is gone').toBeUndefined();
  });

  it('asks the store to refresh ONCE per unresolved plan — a deleted plan cannot poll forever', async () => {
    await render(travelMessage(), []);

    expect(refreshCalls).toBe(1);
    // A plans update that still lacks the plan re-runs the effect; the
    // attempted set is what keeps this at one.
    plans.set([]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(refreshCalls).toBe(1);
  });

  it("copies the flight as my own shared plan on \"I'm on this flight too\"", async () => {
    await render(travelMessage(), [plan()]);

    button("I'm on this flight too")!.click();
    await fixture.whenStable();

    expect(saved.length).toBe(1);
    expect(saved[0]).toEqual(
      jasmine.objectContaining({
        kind: 'flight',
        direction: 'arrival',
        date: '2026-08-25',
        flightNumber: 'WN 220',
        originCode: 'LAX',
        originTime: '07:31',
        destCode: 'RNO',
        destTime: '09:48',
        shared: true,
      }),
    );
    expect(saved[0].id).withContext('a copy is an insert, never an edit of theirs').toBeUndefined();
  });

  it("a refused copy explains itself where the button lives — the store's message renders on this tab", async () => {
    await render(travelMessage(), [plan()]);

    actionError.set("Couldn't save your travel plan. Try again.");
    fixture.detectChanges();

    expect(host().querySelector('[role="alert"]')?.textContent).toContain("Couldn't save your travel plan");
  });

  it('withdraws both actions once my plan covers that direction and day (F-106)', async () => {
    await render(travelMessage(), [plan(), plan({ id: 'tp-mine', userId: 'me', flightNumber: 'UA 1482' })]);

    expect(button("I'm on this flight too")).toBeUndefined();
    expect(button('Add yours')).toBeUndefined();
  });

  it('offers no actions on my own card', async () => {
    await render(travelMessage(), [plan({ userId: 'me' })]);

    expect(text()).toContain('Your flight');
    expect(button("I'm on this flight too")).toBeUndefined();
    expect(button('Add yours')).toBeUndefined();
  });

  it('offers "Add yours" but never the copy on a drive — nobody boards a car by flight number', async () => {
    await render(
      travelMessage({ text: "Maya's drive was added to the itinerary · Fri, Aug 28" }),
      [plan({ kind: 'driving', flightNumber: null, originCode: null, originTime: null, destCode: null, destTime: '16:30', arrivePlace: 'Reno airport' })],
    );

    expect(text()).toContain("Maya's drive");
    expect(button("I'm on this flight too")).toBeUndefined();
    expect(button('Add yours')).toBeDefined();
  });

  it('"Add yours" opens the board with the sheet preset to the card\'s day', async () => {
    await render(travelMessage(), [plan()]);

    button('Add yours')!.click();
    expect(navigations.length).toBe(1);
    expect(navigations[0].commands).toEqual(['../getting-there']);
    expect(navigations[0].state).toEqual({ openTravelSheet: { direction: 'arrival', date: '2026-08-25' } });
  });

  it('a card body tap lands on the board with the card\'s chip selected, no sheet', async () => {
    await render(travelMessage(), [plan()]);

    button("Maya's flight")!.click();
    expect(navigations.length).toBe(1);
    expect(navigations[0].state).toEqual({ selectTravelChip: { direction: 'arrival', date: '2026-08-25' } });
  });
});
