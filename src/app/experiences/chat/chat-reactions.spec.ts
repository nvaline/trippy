import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
import { ReactionTally } from '../photo/reaction-summary';
import { experienceChatStoreStub, itineraryStoreStub, timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Chat message reactions (design 11a/11b, `chat_message_reactions`).
 *
 * `reactionsFor()` and `toggleReaction()` are the store's contract — proven
 * against a real Supabase stub in `experience-chat.store.spec.ts`-adjacent
 * suites. What these pin is the template: a bubble shows only the emoji
 * someone actually used (reverse-F-141, the same rule the photo viewer
 * follows), tapping a shown chip toggles it, and the trigger button opens the
 * full six-emoji picker.
 */
describe('chat reactions', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let toggled: { messageId: string; emoji: string }[];

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };
  const bo: ExperienceMember = { id: 'bo', displayName: 'Bo', initials: 'BO', color: 'bg-teal-700', role: 'member' };

  function message(id: string, authorId: string, text: string): ChatMessage {
    return {
      id,
      authorId,
      text,
      createdAt: new Date('2026-08-21T12:00:00Z'),
      itineraryItemId: null,
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: null,
      deletedById: null,
      deletedAt: null,
    };
  }

  const noReactions: ReactionTally[] = [];
  const oneReaction: ReactionTally[] = [
    { emoji: '👍', count: 2, mine: true },
    { emoji: '❤️', count: 0, mine: false },
    { emoji: '😂', count: 0, mine: false },
    { emoji: '😮', count: 0, mine: false },
    { emoji: '😢', count: 0, mine: false },
    { emoji: '🎉', count: 0, mine: false },
  ];

  async function render(reactionsByMessage: Record<string, ReactionTally[]>): Promise<HTMLElement> {
    toggled = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({
            messages: signal([message('m1', 'bo', 'hi there')]),
            reactionsFor: (id: string) => reactionsByMessage[id] ?? noReactions,
            toggleReaction: (messageId: string, emoji: string) => {
              toggled.push({ messageId, emoji });
              return Promise.resolve();
            },
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [me, bo] },
            isMe: (member: { id: string }) => member.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : bo),
            isOrganiser: () => false,
          },
        },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('shows no reaction chips when nobody has reacted', async () => {
    const host = await render({ m1: noReactions });
    expect(host.querySelector('[aria-label*="reaction"]')).toBeNull();
  });

  it('shows only the emoji actually used, not all six', async () => {
    const host = await render({ m1: oneReaction });
    const chips = Array.from(host.querySelectorAll('[aria-label*="reaction"]'));
    expect(chips.length).withContext('one used emoji, not a permanent row of six').toBe(1);
    expect(chips[0].textContent).toContain('👍');
    expect(chips[0].textContent).toContain('2');
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');
  });

  it('tapping a shown chip toggles that reaction directly, no picker', async () => {
    const host = await render({ m1: oneReaction });
    const chip = host.querySelector('[aria-label*="reaction"]') as HTMLButtonElement;
    chip.click();

    expect(toggled).toEqual([{ messageId: 'm1', emoji: '👍' }]);
  });

  it('opens the full picker from the trigger button and toggles the picked emoji', async () => {
    const host = await render({ m1: noReactions });

    const trigger = host.querySelector('[aria-label="React to this message"]') as HTMLButtonElement;
    expect(trigger).withContext('the per-message react trigger, outside the bubble').toBeTruthy();
    trigger.click();
    fixture.detectChanges();

    const pickerButtons = Array.from(host.querySelectorAll('[appModal] button[aria-label]')) as HTMLButtonElement[];
    expect(pickerButtons.length).withContext('all six palette emoji offered').toBe(6);

    const heart = pickerButtons.find((b) => b.getAttribute('aria-label') === '❤️')!;
    heart.click();
    fixture.detectChanges();

    expect(toggled).toEqual([{ messageId: 'm1', emoji: '❤️' }]);
    // The picker closes itself on pick.
    expect(host.querySelector('[appModal]')).toBeNull();
  });
});
