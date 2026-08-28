import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage } from '../../dashboard/experience';
import { experienceChatStoreStub, itineraryStoreStub, timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The composer's reset path.
 *
 * The bug this exists to prevent: the form submitted with
 * `sendMessage(); messageForm.resetForm()`. resetForm() sets the bound model to
 * null, ngModelChange put that null in the draft signal, and the next render
 * evaluated `!draft().trim()` on the send button — throwing inside change
 * detection. From then on the view could not re-render, so the message the user
 * had just sent (which reached the database fine) only appeared after a reload.
 *
 * These are rendering tests on purpose. A class-only test of sendMessage passes
 * against the broken code, because nothing about the component class was wrong.
 */
describe('chat composer', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let messages: ReturnType<typeof signal<ChatMessage[]>>;
  let sendResult: boolean;
  let sentBodies: string[];

  const author = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  function message(id: string, text: string): ChatMessage {
    return {
      id,
      authorId: author.id,
      text,
      createdAt: new Date('2026-08-03T12:00:00Z'),
      itineraryItemId: null,
      itineraryItemDeletedById: null,
      itineraryItemDeletedAt: null,
      travelPlanId: null,
      deletedById: null,
      deletedAt: null,
    };
  }

  function input(): HTMLInputElement {
    return fixture.nativeElement.querySelector('input[name="draft"]');
  }

  function sendButton(): HTMLButtonElement {
    return fixture.nativeElement.querySelector('button[type="submit"]');
  }

  /** Type into the composer the way a user does, so ngModel picks it up. */
  function type(text: string): void {
    const element = input();
    element.value = text;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    messages = signal<ChatMessage[]>([]);
    sendResult = true;
    sentBodies = [];

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({
            messages,
            sendMessage: (text: string) => {
              sentBodies.push(text);
              return Promise.resolve(sendResult);
            },
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        { provide: ExperienceContext, useValue: { isMe: (m: { id: string }) => m.id === 'me', resolveAuthor: () => author } },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
        { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        { provide: ActivatedRoute, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();
  });

  it('clears the composer after a successful send', async () => {
    type('hello');
    await submit();

    expect(sentBodies).toEqual(['hello']);
    expect(input().value).toBe('');
  });

  it('keeps rendering after a send, so a new message still appears', async () => {
    // The reported symptom, end to end: submit, then let the message arrive the
    // way the realtime channel delivers it. Under the resetForm() version this
    // threw during change detection and the message never reached the DOM.
    type('hello');
    await submit();

    messages.set([message('m1', 'hello')]);
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('hello');
  });

  it('restores the text when the send fails, and stays interactive', async () => {
    sendResult = false;
    type('will fail');
    await submit();

    expect(input().value).toBe('will fail');
    // Still usable: a disabled button here would mean the draft was lost.
    expect(sendButton().disabled).toBe(false);
  });

  it('disables the send button for an empty composer without throwing', () => {
    // Guards the null path directly: whatever empties the composer, the
    // template must be able to evaluate the disabled binding on it.
    expect(sendButton().disabled).toBe(true);
    expect(() => fixture.detectChanges()).not.toThrow();
  });
});
