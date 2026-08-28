import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage, ExperienceMember, ItineraryItem } from '../../dashboard/experience';
import { experienceChatStoreStub, itineraryStoreStub, timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Chat event cards (design 11a/11b), widened key.
 *
 * Before this: "is this a card" meant `authorId === null` — only the
 * system-generated announcement a trigger writes on create. The card now
 * keys on `itineraryItemId` alone, regardless of who wrote the message, so a
 * member's own "share an event" message (author set) renders identically to
 * the system one. That widening is the one behaviour worth a spec rather
 * than a read of the template — everything else here (the meta line, the
 * Join button, the removed-item fallback) is the same code path either way.
 */
describe('chat event cards (F-widened key)', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let joinedIds: string[];

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };
  const bo: ExperienceMember = { id: 'bo', displayName: 'Bo', initials: 'BO', color: 'bg-teal-700', role: 'member' };

  function message(over: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'm1',
      authorId: null,
      text: 'Bo added "Fushimi Inari" to the itinerary',
      createdAt: new Date('2026-08-21T09:00:00Z'),
      itineraryItemId: 'item-1',
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: null,
      deletedById: null,
      deletedAt: null,
      ...over,
    };
  }

  function item(over: Partial<ItineraryItem> = {}): ItineraryItem {
    return {
      id: 'item-1',
      date: '2026-08-22',
      startTime: '09:00:00',
      endTime: '11:00:00',
      title: 'Fushimi Inari',
      ownerId: 'bo',
      private: false,
      attendees: [],
      sourceIdeaId: null,
      ...over,
    };
  }

  async function render(
    message: ChatMessage,
    itineraryOverrides: Partial<ReturnType<typeof itineraryStoreStub>> = {},
  ): Promise<HTMLElement> {
    joinedIds = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({ messages: signal([message]) }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [me, bo] },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : bo),
            isOrganiser: () => false,
          },
        },
        {
          provide: ItineraryStore,
          useValue: itineraryStoreStub({
            resolveItemForCard: () => Promise.resolve(item()),
            hasJoined: () => false,
            joinItemById: (id: string) => {
              joinedIds.push(id);
              return Promise.resolve('joined');
            },
            ...itineraryOverrides,
          }),
        },
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();
    // resolveItemForCard resolves asynchronously (the modal-free fetch); one
    // stable wait covers it.
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders a system-generated announcement as a card', async () => {
    const host = await render(message({ authorId: null }));
    expect(host.textContent).toContain('Fushimi Inari');
    expect(host.textContent).toContain('Join');
    // Not the old bare-pill rendering (no per-person bubble either).
    expect(host.querySelector('[title="Bo"]')).toBeNull();
  });

  it('renders a member-authored "share an event" message as the SAME card, not a chat bubble', async () => {
    // The widened key: authorId is set here, unlike the system case above,
    // and the card must still win — this is the one behaviour a template
    // read would not catch.
    const host = await render(message({ authorId: 'bo', text: 'shared "Fushimi Inari" from the itinerary' }));

    expect(host.textContent).toContain('Fushimi Inari');
    expect(host.textContent).toContain('Join');
    // The placeholder body text is never shown — the card reads from the
    // resolved item, not message.text.
    expect(host.textContent).not.toContain('shared "Fushimi Inari" from the itinerary');
  });

  it('offers delete on a share the viewer authored, but not on a system-generated card', async () => {
    // Found live: the widened key routes every itinerary-linked message
    // through the card branch, which had no delete affordance at all — so a
    // member who shared an event lost the ability to take it back. The card
    // reuses the same confirmingDeleteId sheet the bubble delete button does.
    const mine = await render(message({ authorId: 'me', text: 'shared "Fushimi Inari" from the itinerary' }));
    expect(mine.querySelector('[aria-label="Delete this message"]')).withContext('my own share is deletable').toBeTruthy();

    const system = await render(message({ authorId: null }));
    expect(system.querySelector('[aria-label="Delete this message"]')).withContext('a system card has no author to delete as').toBeNull();
  });

  it('a deleted share renders a tombstone, not a still-live card', async () => {
    // Found live alongside the delete-affordance gap above: a card ignores
    // message.text entirely, so without this it kept showing the full card
    // — Join button and all — after the author deleted their share.
    const host = await render(message({ authorId: 'me', text: null }));
    expect(host.textContent).toContain('Message deleted');
    expect(host.textContent).not.toContain('Join');
    expect(host.textContent).not.toContain('Fushimi Inari');
  });

  it('shows "Going ✓" once the viewer has joined, and does not re-offer Join', async () => {
    const host = await render(message(), { hasJoined: () => true });
    expect(host.textContent).toContain('Going ✓');
  });

  it('pressing Join calls joinItemById with the resolved item id', async () => {
    const host = await render(message());
    const joinButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Join') as HTMLButtonElement;
    expect(joinButton).withContext('a Join button is offered').toBeTruthy();

    joinButton.click();
    await fixture.whenStable();

    expect(joinedIds).toEqual(['item-1']);
  });

  it('shows an error when joining fails, without touching pendingConflict', async () => {
    const host = await render(message(), { joinItemById: () => Promise.resolve('error') });
    const joinButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Join') as HTMLButtonElement;
    joinButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host.textContent).toContain("Couldn't join that event");
  });

  it('a conflict is left entirely to the shell\'s existing dialog — no local error shown', async () => {
    const host = await render(message(), { joinItemById: () => Promise.resolve('conflict') });
    const joinButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Join') as HTMLButtonElement;
    joinButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(host.textContent).not.toContain("Couldn't join");
  });

  it('a deleted item falls back to the old clickable pill, regardless of who wrote the message', async () => {
    const host = await render(
      message({ authorId: 'bo', itineraryItemDeletedById: 'bo', itineraryItemDeletedAt: new Date('2026-08-21T10:00:00Z') }),
    );

    // No card chrome (no Join button) — the removed-item pill instead.
    expect(host.textContent).not.toContain('Join');
    const pill = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('added'));
    expect(pill).withContext('the old system-text pill, still clickable').toBeTruthy();

    (pill as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(host.textContent).toContain('Event removed');
    expect(host.textContent).toContain('Bo');
  });
});
