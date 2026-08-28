import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { PointerService } from '../../core/pointer.service';
import { LONG_PRESS_MS } from '../../shared/long-press.directive';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
import {
  experienceChatStoreStub,
  itineraryStoreStub,
  timelinePhotoStoreStub,
  travelPlansStoreStub,
} from '../../../testing/store-stubs';

/**
 * Deleting a message by holding it — the phone's version of the "×".
 *
 * ONE signal decides both halves (`PointerService.coarse`), which is what these
 * specs are really pinning: a touch device must not be left with neither
 * affordance, and a pointer device must not get both. The gesture and the
 * button are the same action reached two ways.
 *
 * The gesture is armed only where it does something — a message the viewer can
 * delete — because it displaces the browser's own text selection. Everyone
 * else's messages stay selectable, which is the trade the chat template already
 * says it cares about ("neither should join the text or break select-to-copy").
 *
 * Real timers, not jasmine.clock(): its leakage is a documented hazard here,
 * and a 500ms hold costs less than a flaky suite.
 */
describe('chat — long-press to delete', () => {
  let fixture: ComponentFixture<ChatTabComponent>;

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

  async function render(messages: ChatMessage[], coarse: boolean): Promise<HTMLElement> {
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        { provide: PointerService, useValue: { coarse: signal(coarse).asReadonly() } },
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({
            messages: signal(messages),
            deleteMessage: () => Promise.resolve(true),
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

  const deleteButtons = (host: HTMLElement): HTMLButtonElement[] =>
    Array.from(host.querySelectorAll('button')).filter(
      (b) => (b.getAttribute('aria-label') ?? '') === 'Delete this message',
    ) as HTMLButtonElement[];

  /**
   * The bubble carrying the message text — the element the directive is on.
   *
   * The LEAF, not the first div whose text is 'hello': that is an ancestor, and
   * an event dispatched there never reaches the child listener. Every negative
   * spec below would have passed vacuously on the wrong element; only the
   * positive one could tell, and it did.
   */
  const bubble = (host: HTMLElement): HTMLElement =>
    Array.from(host.querySelectorAll('div')).find(
      (d) => d.children.length === 0 && d.textContent?.trim() === 'hello',
    ) as HTMLElement;

  const confirmShowing = (host: HTMLElement): boolean =>
    (host.textContent ?? '').includes('Delete this message?');

  function press(el: HTMLElement, at = { x: 10, y: 10 }): void {
    el.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, button: 0, clientX: at.x, clientY: at.y }),
    );
  }
  const settleAfter = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('drops the "×" on a touch device, where the long-press replaces it', async () => {
    const host = await render([message()], true);
    expect(deleteButtons(host).length)
      .withContext('a 24px target beside a bubble is not the phone affordance')
      .toBe(0);
  });

  it('keeps the "×" on a pointer device, where holding a mouse button means nothing', async () => {
    const host = await render([message()], false);
    expect(deleteButtons(host).length).toBe(1);
  });

  it('opens the delete confirm when the bubble is held', async () => {
    const host = await render([message()], true);
    expect(confirmShowing(host)).toBeFalse();

    press(bubble(host));
    await settleAfter(LONG_PRESS_MS + 60);
    fixture.detectChanges();

    expect(confirmShowing(host))
      .withContext('the same sheet the × opens — one confirm, two ways in')
      .toBeTrue();
  });

  it('does not fire on a tap', async () => {
    // The gesture has to coexist with every ordinary touch in a conversation.
    const host = await render([message()], true);

    const target = bubble(host);
    press(target);
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    await settleAfter(LONG_PRESS_MS + 60);
    fixture.detectChanges();

    expect(confirmShowing(host)).toBeFalse();
  });

  it('does not fire when the finger travels — that is a scroll', async () => {
    // Without this, flicking through the conversation raises a delete dialog
    // under the thumb that was scrolling.
    const host = await render([message()], true);

    const target = bubble(host);
    press(target, { x: 10, y: 10 });
    target.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, isPrimary: true, clientX: 10, clientY: 90 }),
    );
    await settleAfter(LONG_PRESS_MS + 60);
    fixture.detectChanges();

    expect(confirmShowing(host)).toBeFalse();
  });

  it("is inert on someone else's message, so it stays selectable", async () => {
    // canDelete is false there, so the gesture is not armed and the browser's
    // own text selection is untouched — the reason the arming is scoped at all.
    const host = await render([message({ id: 'm2', authorId: 'bo', text: 'hello' })], true);

    press(bubble(host));
    await settleAfter(LONG_PRESS_MS + 60);
    fixture.detectChanges();

    expect(confirmShowing(host)).toBeFalse();
  });

  it('stays inert on a pointer device even if a button is held down', async () => {
    // A mouse held for half a second is not a request to delete anything.
    const host = await render([message()], false);

    press(bubble(host));
    await settleAfter(LONG_PRESS_MS + 60);
    fixture.detectChanges();

    expect(confirmShowing(host)).toBeFalse();
  });
});
