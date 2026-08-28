import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage, ExperienceMember, MemberRole } from '../../dashboard/experience';
import { experienceChatStoreStub, itineraryStoreStub, timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Deleting a chat message, from the thread's side (F-146).
 *
 * The server decides who may delete — `delete_chat_message` checks authorship,
 * organiser rights (`is_experience_admin` since F-144 aligned chat with the
 * other three content kinds), membership and system messages independently, and
 * `audit:e2e:chat-deletion` proves all of it by attempting it. What these specs
 * pin is narrower and is **not** a security claim: that the control is offered
 * only where it would succeed, because an affordance that fails on click is
 * worse than an absent one.
 *
 * The tombstone assertions are the other half. `text === null` means exactly
 * "deleted" — the database guarantees it with
 * `chat_messages_body_present_unless_deleted` — so a thread that rendered a
 * deleted message as an empty bubble would be a bug with no error anywhere.
 */
describe('chat — deleting a message', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let deleted: string[];

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };
  const bo: ExperienceMember = { id: 'bo', displayName: 'Bo', initials: 'BO', color: 'bg-teal-700', role: 'member' };

  function message(over: Partial<ChatMessage> = {}): ChatMessage {
    return {
      id: 'm1',
      authorId: 'me',
      text: 'hello',
      createdAt: new Date('2026-08-03T12:00:00Z'),
      itineraryItemId: null,
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: null,
      deletedById: null,
      deletedAt: null,
      ...over,
    };
  }

  async function render(messages: ChatMessage[], myRole: MemberRole = 'member'): Promise<HTMLElement> {
    deleted = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({
            messages: signal(messages),
            deleteMessage: (id: string) => {
              deleted.push(id);
              return Promise.resolve(true);
            },
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [{ ...me, role: myRole }, bo] },
            isMe: (member: { id: string }) => member.id === 'me',
            resolveAuthor: (id: string) => (id === 'me' ? me : bo),
            // What the real context computes from the viewer's ROLE — which is
            // the point of the F-144 change: canDelete asks this, not createdBy.
            isOrganiser: () => myRole === 'owner' || myRole === 'admin',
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

  function deleteButtons(host: HTMLElement): HTMLButtonElement[] {
    return Array.from(host.querySelectorAll('button')).filter(
      (b) => (b.getAttribute('aria-label') ?? '') === 'Delete this message',
    ) as HTMLButtonElement[];
  }

  it('offers delete on your own message', async () => {
    const host = await render([message()]);
    expect(deleteButtons(host).length).toBe(1);
  });

  it('does not offer it on someone else\'s, when you are a plain member', async () => {
    const host = await render([message({ authorId: 'bo' })], 'member');
    expect(deleteButtons(host).length).toBe(0);
  });

  it('offers it on someone else\'s when you are the owner', async () => {
    // This is what gives F-271's report flow a remedy: before it, the organiser
    // was told a message had been reported and could do nothing about it.
    const host = await render([message({ authorId: 'bo' })], 'owner');
    expect(deleteButtons(host).length).toBe(1);
  });

  it('offers it on someone else\'s when you are an ADMIN (F-144)', async () => {
    // The role became assignable and the server's gate moved to
    // is_experience_admin — an admin without the button would be a remedy the
    // report sheet promises and the thread hides.
    const host = await render([message({ authorId: 'bo' })], 'admin');
    expect(deleteButtons(host).length).toBe(1);
  });

  it('never offers it on a system message, even to an organiser', async () => {
    // author === null marks a trigger-written message: the itinerary's own
    // record rather than anyone's speech, and nobody's to take back.
    const host = await render([message({ authorId: null, text: 'New event added' })], 'owner');
    expect(deleteButtons(host).length).toBe(0);
  });

  it('never offers it on an already-deleted message', async () => {
    const host = await render([message({ text: null, deletedAt: new Date(), deletedById: 'me' })]);
    expect(deleteButtons(host).length).toBe(0);
  });

  it('renders a tombstone rather than an empty bubble', async () => {
    const host = await render([message({ text: null, deletedAt: new Date(), deletedById: 'me' })]);
    expect(host.textContent).toContain('Message deleted');
    expect(host.textContent).not.toContain('hello');
  });

  it('confirms before deleting, and says the row stays visible', async () => {
    const host = await render([message()]);
    deleteButtons(host)[0].click();
    fixture.detectChanges();

    expect(deleted).withContext('nothing deleted on the first tap').toEqual([]);
    // The copy has to be true: the message does not vanish, it becomes a
    // tombstone everyone can see, and that is a surprise worth pre-empting.
    expect(host.textContent).toMatch(/Message deleted/);
    expect(host.textContent).toMatch(/can.?t be undone/i);
  });

  it('deletes the message the control was attached to', async () => {
    const host = await render([message({ id: 'm-target' })]);
    deleteButtons(host)[0].click();
    fixture.detectChanges();

    const confirm = Array.from(host.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === 'Delete',
    ) as HTMLButtonElement;
    confirm.click();
    await fixture.whenStable();

    expect(deleted).toEqual(['m-target']);
  });

  it('cancelling deletes nothing', async () => {
    const host = await render([message()]);
    deleteButtons(host)[0].click();
    fixture.detectChanges();

    const cancel = Array.from(host.querySelectorAll('button')).find(
      (b) => (b.textContent ?? '').trim() === 'Cancel',
    ) as HTMLButtonElement;
    cancel.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(deleted).toEqual([]);
    expect(deleteButtons(host).length).withContext('back to the thread').toBe(1);
  });
});
