import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NewExperienceComponent } from './new-experience.component';
import { ExperienceService } from '../../dashboard/experience.service';
import { GeocodingService } from '../../map/geocoding.service';
import { LocationSearchService, LocationSuggestion } from '../../shared/location-search.service';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from '../shell/member-invites.service';
import { friendsServiceStub, memberInvitesServiceStub } from '../../../testing/store-stubs';

/**
 * Creating an experience, submitted in states it refuses.
 *
 * This form is the one whose validation copy the itinerary form was made to
 * match, so it is worth having pinned. It also carries the only *cross-field*
 * validator in the app (`dateRangeValidator`), which is the case a per-control
 * check cannot express and the one most likely to be lost in a refactor: an end
 * date before the start is not a bad *field*, it is a bad *pair*.
 *
 * The name is `Validators.required` here and — deliberately — **not editable
 * afterwards** (see the `update_experience` entry in `audit/ACCEPTED.md`), which
 * makes refusing a nameless experience the last chance to get it right rather
 * than a small inconvenience.
 */
describe('new experience — what happens when the entry is refused', () => {
  let fixture: ComponentFixture<NewExperienceComponent>;
  let created: unknown[];
  let persisted: [string, number, number][];
  let suggestions: LocationSuggestion[];

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function messages(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('[role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    created = [];
    persisted = [];
    suggestions = [];

    await TestBed.configureTestingModule({
      imports: [NewExperienceComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            addExperience: (input: unknown) => {
              created.push(input);
              return Promise.resolve({ id: 'exp-new' });
            },
            updateExperienceCoordinates: () => undefined,
          },
        },
        {
          provide: GeocodingService,
          useValue: {
            persistCoordinates: (id: string, lat: number, lng: number) => {
              persisted.push([id, lat, lng]);
              return Promise.resolve();
            },
          },
        },
        // Typing into the location field must never let a debounce fire a real
        // Photon request out of Karma.
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve(suggestions) } },
        // Both root-provided since the create page grew invites; the real ones
        // build a real Supabase client and fire requests out of Karma.
        { provide: FriendsService, useValue: friendsServiceStub() },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);

    fixture = TestBed.createComponent(NewExperienceComponent);
    fixture.detectChanges();
  });

  it('names both missing fields when submitted empty', async () => {
    await submit();

    expect(created).toEqual([]);
    // Both in the app's voice since F-098 — "Required." beside "Give your
    // experience a name." was two registers on one form.
    expect(messages()).toEqual(['Give your experience a name.', 'Pick a start date.']);
  });

  it('keeps everything typed when only one field is wrong', async () => {
    type('location', 'Lake Tahoe, CA');
    type('startDate', '2026-08-10');
    await submit();

    expect(created).toEqual([]);
    expect(messages()).toEqual(['Give your experience a name.']);
    expect(field('location').value).toBe('Lake Tahoe, CA');
    expect(field('startDate').value).toBe('2026-08-10');
  });

  it('refuses an end date before the start date, and says which pair is wrong', async () => {
    type('name', 'Tahoe Trip 2026');
    type('startDate', '2026-08-20');
    type('endDate', '2026-08-10');
    await submit();

    expect(created).toEqual([]);
    expect(messages()).toEqual(["End date can't be before the start date."]);
    // Both halves of the pair stay on screen — the user has to see them
    // together to know which one to move.
    expect(field('startDate').value).toBe('2026-08-20');
    expect(field('endDate').value).toBe('2026-08-10');
  });

  it('accepts an end date equal to the start date', async () => {
    // A one-day trip is a real trip; a range validator that rejects it would be
    // an off-by-one nobody notices until someone plans a day out.
    type('name', 'Day trip');
    type('startDate', '2026-08-10');
    type('endDate', '2026-08-10');
    await submit();

    expect(created.length).toBe(1);
  });

  it('creates the experience once the entry is complete', async () => {
    type('name', 'Tahoe Trip 2026');
    type('startDate', '2026-08-10');
    type('endDate', '2026-08-14');
    await submit();

    expect(created).toEqual([
      jasmine.objectContaining({ name: 'Tahoe Trip 2026', startDate: '2026-08-10', endDate: '2026-08-14' }),
    ]);
    expect(persisted).withContext('free-typed locations write no coordinates').toEqual([]);
  });

  it('persists a picked suggestion\'s coordinates against the new experience', async () => {
    // The whole reason the autocomplete exists: a picked place carries exact
    // coordinates, so the map pins the real spot instead of geocoding the
    // text later and possibly landing on a same-named town elsewhere.
    jasmine.clock().install();
    try {
      suggestions = [{ label: 'Lake Tahoe, CA, United States', lat: 39.09, lng: -120.03 }];

      type('name', 'Tahoe Trip 2026');
      type('startDate', '2026-08-10');
      type('location', 'Lake Tahoe');
      jasmine.clock().tick(301);
      await fixture.whenStable();
      fixture.detectChanges();

      const option = fixture.nativeElement.querySelector('[role="option"] button') as HTMLButtonElement;
      option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      fixture.detectChanges();
    } finally {
      // Uninstalled before the awaits below: submit() must run on the real
      // clock, or whenStable deadlocks waiting on frozen timers.
      jasmine.clock().uninstall();
    }

    await submit();

    expect(created).toEqual([jasmine.objectContaining({ location: 'Lake Tahoe, CA, United States' })]);
    expect(persisted).toEqual([['exp-new', 39.09, -120.03]]);
  });
});
