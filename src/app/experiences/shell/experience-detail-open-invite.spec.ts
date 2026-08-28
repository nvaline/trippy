import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceContext } from './experience-context';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { IdeasStore } from '../ideas/ideas.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Arriving from the create page with nobody invited in-app opens the invite
 * modal (router state `openInvite`), so the share link is in hand at the one
 * moment it is the only way to bring the group.
 *
 * The state is cleared after use because history.state survives a reload in
 * some browsers — without the clear, every refresh of the trip page would
 * re-open the modal, turning a welcome into a nag.
 */
describe('experience page — the invite modal opens itself after a solo create', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let openInviteModal: jasmine.Spy;

  async function render(): Promise<void> {
    const experience = {
      id: 'e1',
      name: 'Kyoto',
      location: 'Kyoto, JP',
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      createdBy: 'me',
      members: [],
    };

    openInviteModal = jasmine.createSpy('openInviteModal');

    // The detail component provides its own stores, so they are overridden on
    // the component — the harness experience-header-collapse.spec.ts
    // established.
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
          { provide: ExperienceDetailStore, useValue: experienceDetailStoreStub({ openInviteModal }) },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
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
  }

  afterEach(() => {
    // Never leak router state into another spec's history.
    history.replaceState({}, '');
  });

  it('opens the modal when the navigation carried openInvite, then clears it', async () => {
    history.replaceState({ openInvite: true }, '');
    await render();

    expect(openInviteModal).toHaveBeenCalled();
    expect(history.state?.['openInvite'])
      .withContext('cleared so a page refresh does not re-open the modal')
      .toBeFalsy();
  });

  it('does nothing on an ordinary arrival', async () => {
    history.replaceState({}, '');
    await render();

    expect(openInviteModal).not.toHaveBeenCalled();
  });
});
