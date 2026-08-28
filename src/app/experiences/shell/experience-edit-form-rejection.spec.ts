import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';
import { LocationSearchService } from '../../shared/location-search.service';

/**
 * The edit-experience form, submitted with a date range that cannot hold.
 *
 * The last of the seventeen forms in `scripts/form-contract.test.mjs`'s
 * registry, and the one whose refusal costs the most to get wrong: the name is
 * **not editable** (see `ACCEPTED.md`), so this modal is the only way to correct
 * an experience at all, and the dates it edits are what the itinerary's day grid
 * is generated from.
 *
 * `experience-edit.spec.ts` already covers the store — that a *failed save*
 * keeps the modal open rather than discarding the edit. This covers the layer in
 * front of it: a range the form itself refuses must never reach the store, and
 * must say which pair is wrong while both halves are still on screen.
 *
 * The harness replaces the component's own `providers` array wholesale via
 * `overrideComponent`, because component-level providers shadow anything the
 * TestBed supplies — the six stores would otherwise be constructed for real and
 * reach for Supabase on the way up.
 */
describe('edit experience — what happens when the range is refused', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let saved: unknown[];
  let editingExperience: ReturnType<typeof signal<boolean>>;

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const }],
  };

  function control(name: string): HTMLInputElement {
    const bound = fixture.nativeElement.querySelector(`[formcontrolname="${name}"]`) as HTMLElement;
    // The location control is the autocomplete component now; the element a
    // test types into is its inner input.
    return (bound.matches('input') ? bound : bound.querySelector('input')) as HTMLInputElement;
  }

  function type(name: string, value: string): void {
    const input = control(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function messages(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('form [role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    saved = [];
    editingExperience = signal(false);

    const storeStub = experienceDetailStoreStub({
      editingExperience,
      isCreator: signal(true),
      openEditExperience: () => editingExperience.set(true),
      closeEditExperience: () => editingExperience.set(false),
      saveExperience: (input: unknown) => {
        saved.push(input);
        return Promise.resolve(true);
      },
    });

    const itineraryStub = itineraryStoreStub();

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => ['2026-08-10'] } },
          { provide: ExperienceDetailStore, useValue: storeStub },
          { provide: ItineraryStore, useValue: itineraryStub },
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
        // Typing into the location field must never let a debounce fire a real
        // Photon request out of Karma.
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve([]) } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // Opened through the real control rather than by setting the signal: it is
    // the *component's* openEditExperience that seeds the form from the
    // experience, and flipping the store's flag alone renders an empty modal.
    (fixture.nativeElement.querySelector('[aria-label="Edit experience"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('opens on the experience it is editing, so nothing below passes vacuously', () => {
    expect(control('location').value).toBe('Lake Tahoe, CA');
    expect(control('startDate').value).toBe('2026-08-10');
  });

  it('refuses an end date before the start, and says so', async () => {
    type('endDate', '2026-08-01');
    await submit();

    expect(saved).toEqual([]);
    expect(messages()).toEqual(["The end date can't be before the start date."]);
  });

  it('keeps both dates and the location on screen when it refuses', async () => {
    type('location', 'Osaka, Japan');
    type('endDate', '2026-08-01');
    await submit();

    // Both halves of the pair have to stay visible: only seeing them together
    // tells the user which one to move.
    expect(control('startDate').value).toBe('2026-08-10');
    expect(control('endDate').value).toBe('2026-08-01');
    expect(control('location').value).toBe('Osaka, Japan');
  });

  it('refuses a cleared start date rather than saving an open-ended trip', async () => {
    // start_date is what experienceDays() generates the itinerary grid from;
    // an experience without one has no grid at all.
    type('startDate', '');
    await submit();

    expect(saved).toEqual([]);
  });

  it('keeps the modal open on a refusal', async () => {
    type('endDate', '2026-08-01');
    await submit();

    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('saves once the range holds, treating a blank end as a one-day trip', async () => {
    type('endDate', '');
    await submit();

    expect(saved).toEqual([
      { location: 'Lake Tahoe, CA', startDate: '2026-08-10', endDate: '2026-08-10' },
    ]);
  });
});
