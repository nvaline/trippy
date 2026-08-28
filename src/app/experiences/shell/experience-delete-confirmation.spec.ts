import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub, experienceChatStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';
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
import { SignedUrlCache } from '../shared/signed-url-cache';
import { GeocodingService } from '../../map/geocoding.service';
import {
  experienceServiceStub,
  expensesStoreStub,
  friendsServiceStub,
  itineraryStoreStub,
  memberInvitesServiceStub,
} from '../../../testing/store-stubs';
import { AuthService } from '../../core/auth.service';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from './member-invites.service';

/**
 * Deleting an experience, which is the one action in the app that cannot be
 * undone and does not only affect the person doing it.
 *
 * It used to be a 36px button on the cover image, sitting one tap from Edit, on
 * a photo people swipe past — and one press from a confirmation whose primary
 * button said "Permanently delete". F-084 had already moved *focus* off that
 * button after a reflex Enter destroyed a trip; this moves the whole entrance.
 *
 * The gates now are: reach it only from inside the edit dialog, type the word,
 * then press again on a screen that says what happens. The typed word is the
 * load-bearing one — a mis-tap, a fat finger and a stray Enter can all produce
 * a press, and none of them can produce five specific characters.
 *
 * These specs drive the real store rather than a stub, because the gates are
 * the store's own guards and a stub would assert nothing about them.
 */
describe('deleting an experience', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let deleted: string[];

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const }],
  };

  function el(selector: string): HTMLElement | null {
    return fixture.nativeElement.querySelector(selector);
  }

  function byText(tag: string, label: string): HTMLElement | undefined {
    const nodes = fixture.nativeElement.querySelectorAll(tag) as NodeListOf<HTMLElement>;
    return Array.from(nodes).find((node) => node.textContent?.trim().startsWith(label));
  }

  const text = () => fixture.nativeElement.textContent as string;

  function type(value: string): void {
    const input = el('#deleteConfirm') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** Open the edit dialog, then the delete dialog through the real entry point. */
  async function openDeleteDialog(): Promise<void> {
    byText('button', 'Delete this experience')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    deleted = [];

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          { provide: ExperienceContext, useValue: { experience, days: () => ['2026-08-10'] } },
          ExperienceDetailStore,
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
        { provide: BlocksService, useValue: blocksServiceStub() },
        provideRouter([]),
        // The store reaches the cache directly since F-189 — leaving an
        // experience drops this client's signed URLs for it — so a spec that
        // builds the real store has to stand one in, or the real one builds a
        // Supabase client and every assertion times out.
        { provide: SignedUrlCache, useValue: { forgetExperience: () => undefined, forget: () => undefined } },
        // Same disease, second vector: the store injects GeocodingService for
        // the location autocomplete's picked coordinates, and the real one
        // also builds a Supabase client.
        { provide: GeocodingService, useValue: { persistCoordinates: () => Promise.resolve() } },
        {
          provide: ExperienceService,
          useValue: experienceServiceStub({
            deleteExperience: (id: string) => {
              deleted.push(id);
              return Promise.resolve();
            },
          }),
        },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map() as never } } },
        // The real ExperienceDetailStore is the point of this suite — its
        // guards are what is under test — but it injects three services that
        // reach for Supabase on construction. Stub the services, keep the store.
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // Every spec starts from the edit dialog, since that is now the only door.
    (el('[aria-label="Edit experience"]') as HTMLButtonElement).click();
    fixture.detectChanges();
  });

  it('is not reachable from the cover image any more', () => {
    // The mis-tap this whole change is about: a 36px destructive button beside
    // Edit, on an image people swipe past.
    expect(el('[aria-label="Delete experience"]')).toBeNull();
  });

  it('is reachable from the bottom of the edit dialog', () => {
    const entry = byText('button', 'Delete this experience');
    expect(entry).withContext('the edit dialog needs a way through to delete').toBeDefined();
    expect(entry!.className).withContext('it should read as destructive').toContain('rose');
  });

  it('warns that it is permanent, for everyone, and that members are told', async () => {
    await openDeleteDialog();

    expect(text()).toContain('every member');
    expect(text()).toContain('cannot be undone');
    // True of the database, not just the copy: on_experience_deleted inserts a
    // notification for every member except the deleter.
    expect(text()).toContain('Everyone who joined will be notified');
  });

  it('leaves the edit dialog rather than stacking two', async () => {
    await openDeleteDialog();

    // Nested dialogs give the focus trap two hosts and the user two Escapes.
    expect(byText('button', 'Save changes')).toBeUndefined();
  });

  it('will not proceed until the word is typed', async () => {
    await openDeleteDialog();
    const proceed = byText('button', 'Continue') as HTMLButtonElement;

    expect(proceed.disabled).toBeTrue();

    type('delet');
    expect((byText('button', 'Continue') as HTMLButtonElement).disabled).toBeTrue();

    type('delete');
    expect((byText('button', 'Continue') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('accepts the word as typed by a real person', async () => {
    // A speed bump, not a spelling test: autocapitalise on a phone and a
    // trailing space from a paste are not signs of an accident.
    await openDeleteDialog();
    type('  Delete ');

    expect((byText('button', 'Continue') as HTMLButtonElement).disabled).toBeFalse();
  });

  it('asks once more before doing it, and deletes nothing until then', async () => {
    await openDeleteDialog();
    type('delete');
    (byText('button', 'Continue') as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(text()).toContain('Last chance');
    expect(deleted).withContext('the typed word must not be the last gate').toEqual([]);

    (byText('button', 'Yes, delete it forever') as HTMLButtonElement).click();
    await fixture.whenStable();

    expect(deleted).toEqual(['exp-1']);
  });

  it('starts from a clean slate after being abandoned', async () => {
    // A typed word left over from an abandoned attempt would put the next
    // opening one press from a permanent delete.
    await openDeleteDialog();
    type('delete');
    (byText('button', 'Cancel') as HTMLButtonElement).click();
    fixture.detectChanges();

    (el('[aria-label="Edit experience"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await openDeleteDialog();

    expect((el('#deleteConfirm') as HTMLInputElement).value).toBe('');
    expect((byText('button', 'Continue') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('does not open on the destructive button', async () => {
    // F-084: the reflex Enter after a dialog appears destroyed a trip and every
    // photo in it. The final step must open with focus somewhere safe.
    await openDeleteDialog();
    type('delete');
    (byText('button', 'Continue') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(document.activeElement?.textContent?.trim()).not.toBe('Yes, delete it forever');
  });
});
