import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ChatTabComponent } from './chat-tab.component';
import { ExperienceDetailComponent } from '../shell/experience-detail.component';
import { ExperienceDetailStore } from '../shell/experience-detail.store';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { IdeasStore } from '../ideas/ideas.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub,
  timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Keyboard-docking and bottom-nav hiding (design 11b).
 *
 * `composerFocused` lives on `ExperienceChatStore` specifically so the tab
 * that sets it and the shell that reads it share one instance with no new
 * plumbing (see the store's own doc comment). Two things are worth pinning
 * independently: that the composer's focus/blur actually drive the signal,
 * and that the shell's nav responds to it — a signal nothing reads is a
 * silent no-op, which is exactly the shape of bug a spec like this exists to
 * catch before a live walk does.
 */
describe('chat composer — keyboard docking (design 11b)', () => {
  it('focusing the message input sets composerFocused, blurring clears it', async () => {
    const composerFocused = signal(false);

    await TestBed.configureTestingModule({
      imports: [ChatTabComponent],
      providers: [
        provideRouter([]),
        { provide: ExperienceChatStore, useValue: experienceChatStoreStub({ composerFocused }) },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', createdBy: 'owner', members: [] },
            isMe: () => false,
            resolveAuthor: () => ({ id: 'x', displayName: 'X', initials: 'X', color: '', role: 'member' as const }),
            isOrganiser: () => false,
          },
        },
        { provide: ItineraryStore, useValue: itineraryStoreStub() },
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
        { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(ChatTabComponent);
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('input[name="draft"]') as HTMLInputElement;

    input.dispatchEvent(new Event('focus'));
    expect(composerFocused()).toBeTrue();

    input.dispatchEvent(new Event('blur'));
    expect(composerFocused()).toBeFalse();
  });
});

describe('experience shell — bottom nav hides while the composer is focused', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;

  async function render(composerFocused: ReturnType<typeof signal<boolean>>): Promise<HTMLElement> {
    const experience = {
      id: 'e1',
      name: 'Kyoto',
      location: 'Kyoto, JP',
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      createdBy: 'owner',
      members: [],
    };

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          {
            provide: ExperienceContext,
            useValue: {
              experience,
              days: () => ['2026-09-01'],
              isMe: () => false,
              resolveAuthorOrNull: () => null,
            },
          },
          { provide: ExperienceDetailStore, useValue: experienceDetailStoreStub() },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub({ composerFocused }) },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        ],
      },
    });

    await TestBed.configureTestingModule({
      imports: [ExperienceDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map() as never } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders the nav when the composer is not focused', async () => {
    const host = await render(signal(false));
    expect(host.querySelector('nav[aria-label="Primary"]')).toBeTruthy();
  });

  it('removes the nav entirely — not just visually — while the composer is focused', async () => {
    const host = await render(signal(true));
    // Gated with @if, not a CSS class: an in-flow element has to stop
    // occupying layout space for the composer below it to actually dock
    // against the keyboard, not merely become invisible in place.
    expect(host.querySelector('nav[aria-label="Primary"]')).toBeNull();
  });

  it('restores the nav the moment the composer blurs', async () => {
    const composerFocused = signal(true);
    const host = await render(composerFocused);
    expect(host.querySelector('nav[aria-label="Primary"]')).toBeNull();

    composerFocused.set(false);
    fixture.detectChanges();

    expect(host.querySelector('nav[aria-label="Primary"]')).toBeTruthy();
  });
});
