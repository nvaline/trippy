import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryDay, ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ChatMessage, ExperienceMember } from '../../dashboard/experience';
import { experienceChatStoreStub, itineraryStoreStub, timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The composer's "+" menu (design 11a/11b): add photos, or share an event.
 *
 * Both reuse existing machinery rather than inventing new write paths —
 * `TimelinePhotoStore.uploadPhotos()` verbatim, and `ExperienceChatStore
 * .shareItineraryItem()` for the picker's other half — so what these specs
 * pin is the glue: the menu opens/closes, a clean upload posts an
 * announcement into chat, and a failed one does not.
 */
describe('chat composer — add photos / share an event', () => {
  let fixture: ComponentFixture<ChatTabComponent>;
  let host: HTMLElement;
  let uploadedFiles: File[][];
  let sentBodies: string[];
  let sharedItemIds: string[];
  let photoErrorAfterUpload: string | null;

  beforeEach(() => {
    photoErrorAfterUpload = null;
  });

  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' };

  function message(): ChatMessage[] {
    return [];
  }

  function days(): ItineraryDay[] {
    return [
      {
        date: '2026-08-22',
        items: [
          {
            id: 'item-1',
            date: '2026-08-22',
            startTime: '09:00:00',
            endTime: '11:00:00',
            title: 'Fushimi Inari',
            ownerId: 'me',
            private: false,
            attendees: [],
            sourceIdeaId: null,
          },
        ],
      },
    ];
  }

  async function render(itineraryDays: ItineraryDay[] = days()): Promise<void> {
    uploadedFiles = [];
    sentBodies = [];
    sharedItemIds = [];
    const photoErrorSignal = signal<string | null>(null);

    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceChatStore,
          useValue: experienceChatStoreStub({
            messages: signal(message()),
            sendMessage: (text: string) => {
              sentBodies.push(text);
              return Promise.resolve(true);
            },
            shareItineraryItem: (itemId: string) => {
              sharedItemIds.push(itemId);
              return Promise.resolve(true);
            },
          }),
        },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [me] },
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: () => me,
            isOrganiser: () => false,
          },
        },
        { provide: ItineraryStore, useValue: itineraryStoreStub({ itineraryDays: signal(itineraryDays) }) },
        {
          provide: TimelinePhotoStore,
          useValue: timelinePhotoStoreStub({
            photoError: photoErrorSignal,
            uploadPhotos: (files: File[]) => {
              uploadedFiles.push(files);
              // Mirrors the real store: photoError is set as a side effect of
              // the upload, read by the caller only after it resolves.
              photoErrorSignal.set(photoErrorAfterUpload);
              return Promise.resolve();
            },
          }),
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();
    host = fixture.nativeElement as HTMLElement;
  }

  async function openAttachMenu(): Promise<void> {
    const plus = host.querySelector('[aria-label="Add to this message"]') as HTMLButtonElement;
    plus.click();
    fixture.detectChanges();
  }

  async function pickPhotos(files: File[]): Promise<void> {
    const input = host.querySelector('input[type="file"][aria-label="Add photos"]') as HTMLInputElement;
    const dt = new DataTransfer();
    files.forEach((f) => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('the "+" button opens a menu with Add photos and Share an event', async () => {
    await render();
    await openAttachMenu();

    expect(host.textContent).toContain('Add photos');
    expect(host.textContent).toContain('Share an event');
  });

  it('a clean upload posts a plain-text announcement into chat', async () => {
    await render();
    await openAttachMenu();
    await pickPhotos([new File(['a'], 'a.jpg', { type: 'image/jpeg' }), new File(['b'], 'b.jpg', { type: 'image/jpeg' })]);

    expect(uploadedFiles.length).toBe(1);
    expect(uploadedFiles[0].length).toBe(2);
    expect(sentBodies).toEqual(['📷 Shared 2 photos']);
  });

  it('a single photo is worded in the singular', async () => {
    await render();
    await openAttachMenu();
    await pickPhotos([new File(['a'], 'a.jpg', { type: 'image/jpeg' })]);

    expect(sentBodies).toEqual(['📷 Shared 1 photo']);
  });

  it('a failed upload posts no announcement — never claims what did not land', async () => {
    photoErrorAfterUpload = 'Storage limit reached for this trip.';
    await render();
    await openAttachMenu();
    await pickPhotos([new File(['a'], 'a.jpg', { type: 'image/jpeg' })]);

    expect(uploadedFiles.length).toBe(1);
    expect(sentBodies).toEqual([]);
    expect(host.textContent).toContain('Storage limit reached for this trip.');
  });

  it('Share an event opens a picker over the itinerary and posts the pick', async () => {
    await render();
    await openAttachMenu();

    const shareButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Share an event') as HTMLButtonElement;
    shareButton.click();
    fixture.detectChanges();

    expect(host.textContent).toContain('Fushimi Inari');

    const itemButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Fushimi Inari')) as HTMLButtonElement;
    itemButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(sharedItemIds).toEqual(['item-1']);
    // The picker closes on a successful share.
    expect(host.textContent).not.toContain('Share an event');
  });

  it('an empty itinerary says so instead of showing a blank sheet', async () => {
    await render([{ date: '2026-08-22', items: [] }]);
    await openAttachMenu();

    const shareButton = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Share an event') as HTMLButtonElement;
    shareButton.click();
    fixture.detectChanges();

    expect(host.textContent).toContain('No itinerary items yet.');
  });
});
