import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { signal } from '@angular/core';
import { ItineraryTabComponent } from './itinerary-tab.component';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceMember, ItineraryItem } from '../../dashboard/experience';
import { itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The agenda card's third row, by the four relationships a user can have to
 * an event: private (mine, so nothing to show), invited and undecided
 * (Accept/Decline), attending (avatar stack + "You're going"), and a public
 * event the user isn't part of at all — which renders no third row, not a
 * fourth invented state. Join for that last case stays reachable through the
 * unchanged item-detail modal, which the tap-target test below also pins:
 * an RSVP button must never also open it.
 */
describe('ItineraryTabComponent — agenda card RSVP states', () => {
  let fixture: ComponentFixture<ItineraryTabComponent>;

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };
  const ada: ExperienceMember = { id: 'ada', displayName: 'Ada', initials: 'AD', color: 'bg-rose-500', role: 'member' as const };

  const privateItem: ItineraryItem = {
    id: 'i-private',
    date: '2026-08-10',
    startTime: '19:00',
    endTime: '19:30',
    title: 'Call home',
    ownerId: 'me',
    private: true,
    attendees: [],
    sourceIdeaId: null,
  };
  const invitedItem: ItineraryItem = {
    id: 'i-invited',
    date: '2026-08-10',
    startTime: '11:00',
    endTime: '13:00',
    title: 'Gear rental run',
    ownerId: 'ada',
    private: false,
    attendees: [{ id: 'att-1', memberId: 'me', status: 'pending' }],
    sourceIdeaId: null,
  };
  const attendingItem: ItineraryItem = {
    id: 'i-attending',
    date: '2026-08-10',
    startTime: '08:30',
    endTime: '10:00',
    title: 'Cabin check-in',
    ownerId: 'ada',
    private: false,
    attendees: [{ id: 'att-2', memberId: 'me', status: 'accepted' }],
    sourceIdeaId: null,
  };
  const spectatorItem: ItineraryItem = {
    id: 'i-spectator',
    date: '2026-08-10',
    startTime: '15:00',
    endTime: '16:00',
    title: 'Group hike',
    ownerId: 'ada',
    private: false,
    attendees: [],
    sourceIdeaId: null,
  };

  async function setup(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ItineraryTabComponent],
      providers: [
        {
          provide: ItineraryStore,
          useValue: itineraryStoreStub({
            itineraryDays: signal([{ date: '2026-08-10', items: [privateItem, invitedItem, attendingItem, spectatorItem] }]),
            myPendingAttendee: (item: ItineraryItem) => (item.id === 'i-invited' ? item.attendees[0] : null),
            hasJoined: (item: ItineraryItem) => item.id === 'i-attending',
            attendingMembers: (item: ItineraryItem) => (item.id === 'i-attending' ? [ada, me] : []),
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1', members: [me, ada], startDate: '2026-08-10', endDate: '2026-08-10' },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => [me, ada].find((m) => m.id === id) ?? ada,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ItineraryTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function card(itemId: string): HTMLElement {
    return fixture.nativeElement.querySelector(`[data-item-id="${itemId}"]`);
  }

  it('dims a private event and shows no RSVP row', async () => {
    await setup();

    const el = card('i-private');
    expect(el.className).toContain('opacity-75');
    expect(el.textContent).toContain('Private — only you');
    expect(el.textContent).not.toContain('Accept invite');
    expect(el.textContent).not.toContain("You're going");
  });

  it('offers Accept/Decline for a pending invite', async () => {
    await setup();

    const text = card('i-invited').textContent!;
    expect(text).toContain('Accept invite');
    expect(text).toContain('Decline');
  });

  it('shows the attendee stack and "You\'re going" once attending', async () => {
    await setup();

    const text = card('i-attending').textContent!;
    expect(text).toContain("You're going");
    expect(text).toContain('AD');
    expect(text).toContain('ME');
  });

  it('renders no RSVP row for a public event the user is not part of', async () => {
    await setup();

    const text = card('i-spectator').textContent!;
    expect(text).not.toContain('Accept invite');
    expect(text).not.toContain("You're going");
  });

  it('an RSVP button tap never also opens the item modal', async () => {
    await setup();
    // The stub's default openItem is already a jasmine.Spy (unused()), so it
    // is read directly rather than wrapped in a second spyOn — spying on an
    // already-spied property throws.
    const openItem = TestBed.inject(ItineraryStore).openItem as jasmine.Spy;

    const acceptButton = Array.from(card('i-invited').querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Accept invite',
    ) as HTMLButtonElement;
    acceptButton.click();
    fixture.detectChanges();

    expect(openItem).not.toHaveBeenCalled();
  });

  it('tapping the title/meta area opens the item modal', async () => {
    await setup();
    const openItem = TestBed.inject(ItineraryStore).openItem as jasmine.Spy;

    (card('i-spectator').querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(openItem).toHaveBeenCalledWith(spectatorItem);
  });
});
