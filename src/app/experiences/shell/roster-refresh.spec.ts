import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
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
import { DashboardComponent } from '../../dashboard/dashboard.component';
import { ExperienceService } from '../../dashboard/experience.service';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { SignedUrlCache } from '../shared/signed-url-cache';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from './member-invites.service';
import { NotificationsService } from '../../core/notifications.service';
import { REFRESH_MIN_INTERVAL_MS } from '../shared/refresh-gate';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  friendsServiceStub,
  itineraryStoreStub,
  memberInvitesServiceStub,
  pushServiceStub, travelPlansStoreStub } from '../../../testing/store-stubs';
import { PushService } from '../../core/push.service';

/**
 * The roster re-reads itself now (F-285).
 *
 * `ExperienceService` is `providedIn: 'root'` and loaded once per signed-in
 * user, then again only for whoever *caused* a roster change — remove, promote,
 * transfer. So another member joining, leaving or being promoted never reached
 * this client at all until a full page reload. F-113 gave six datasets a
 * `RefreshGate` and skipped the only one that is purely about other people,
 * which is the only one a single client can never keep current by itself.
 *
 * Measured with three live clients before the fix: after C joined, the server
 * roster read 3 and A's snapshot still read 2. Because `ExpensesStore.refresh()`
 * *does* re-read, C's split arrived on A's screen and rendered against the stale
 * roster as "(no longer a member)" beside a live debt.
 *
 * Two halves, and both are needed — a gate nobody calls fixes nothing, and a
 * caller with no gate is a fetch storm. `refresh-gate.spec.ts` owns the gate's
 * timing; what these specs own is the *wiring*. The rendered consequence — that
 * the marker stays off a member who has merely not been fetched yet — lives in
 * `departed-resolution.spec.ts`.
 */
describe('the roster refreshes like everything else (F-285)', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  describe('ExperienceService has a gate', () => {
    let service: ExperienceService;
    let selects: number;

    function supabaseStub() {
      const experiences: Record<string, unknown> = {};
      Object.assign(experiences, {
        select: () => experiences,
        eq: () => experiences,
        order: () => experiences,
        then: (resolve: (v: unknown) => unknown) => {
          selects += 1;
          return resolve({ data: [], error: null });
        },
      });

      return { rowGoneAt: signal(0), client: { from: () => experiences } };
    }

    beforeEach(async () => {
      selects = 0;

      TestBed.configureTestingModule({
        providers: [
        { provide: PushService, useValue: pushServiceStub() },
          ExperienceService,
          { provide: SupabaseService, useValue: supabaseStub() },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: SignedUrlCache, useValue: { signAll: () => Promise.resolve(new Map()) } },
        ],
      });

      service = TestBed.inject(ExperienceService);
      await settle();
    });

    it('loads once at construction', () => {
      expect(selects).toBe(1);
    });

    it('exposes a refresh for a page to call', () => {
      expect(typeof service.refresh).toBe('function');
    });

    it('swallows a refresh that follows the constructor load immediately', async () => {
      // Deliberately swallowed. The constructor load marked the gate moments
      // ago, and both the dashboard and the experience shell call refresh() on
      // entry — so a cold start reaches this within milliseconds and must not
      // fetch the same rows twice.
      service.refresh();
      await settle();

      expect(selects).toBe(1);
    });

    it('re-reads once past the gate window', async () => {
      // A real wait, not a faked clock: RefreshGate captures `Date.now` as a
      // direct reference at construction, so jasmine's clock cannot reach it —
      // the same constraint friends-load-state.spec.ts records. The gate's
      // timing is covered exhaustively there and in refresh-gate.spec.ts; what
      // this pins is only that refresh() reaches load() at all once it opens.
      await new Promise((resolve) => setTimeout(resolve, REFRESH_MIN_INTERVAL_MS + 50));
      service.refresh();
      await settle();

      expect(selects).toBe(2);
    });
  });

  describe('the experience page calls it', () => {
    let fixture: ComponentFixture<ExperienceDetailComponent>;
    let refresh: jasmine.Spy;

    beforeEach(async () => {
      refresh = jasmine.createSpy('refresh');

      const experience = {
        id: 'e1',
        name: 'Kyoto',
        location: 'Kyoto, JP',
        startDate: '2026-09-01',
        endDate: '2026-09-03',
        createdBy: 'owner',
        members: [],
      };

      // The detail component provides its own stores, so they are overridden on
      // the component rather than in the TestBed — the harness
      // experience-header-collapse.spec.ts established.
      TestBed.overrideComponent(ExperienceDetailComponent, {
        set: {
          providers: [
        { provide: PushService, useValue: pushServiceStub() },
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
            { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
            { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
          ],
        },
      });

      await TestBed.configureTestingModule({
        imports: [ExperienceDetailComponent],
        providers: [
        { provide: PushService, useValue: pushServiceStub() },
          provideRouter([]),
          { provide: ExperienceService, useValue: experienceServiceStub({ refresh }) },
          { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map() as never } } },
        ],
      }).compileComponents();

      fixture = TestBed.createComponent(ExperienceDetailComponent);
      fixture.detectChanges();
    });

    it('refreshes the roster on entry', () => {
      // Every tab component refreshes its own store from its constructor. The
      // roster has no tab of its own, which is exactly how it came to be the one
      // dataset nothing re-read.
      expect(refresh).toHaveBeenCalled();
    });

    it('refreshes the roster when the window becomes visible again', () => {
      refresh.calls.reset();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(refresh).toHaveBeenCalled();
    });

    it('does not refresh when the window is going away rather than arriving', () => {
      // The handler returns early on anything but 'visible'. Without that, this
      // fires on the way out too — twice the fetches for no fresher data.
      refresh.calls.reset();
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));

      expect(refresh).not.toHaveBeenCalled();
    });
  });

  describe('the dashboard calls it', () => {
    it('refreshes the roster on entry', async () => {
      // The cards carry an avatar stack and a "+N" head count off the same
      // cache, so this is where a stale roster is visible before you have opened
      // anything.
      const refresh = jasmine.createSpy('refresh');

      await TestBed.configureTestingModule({
        imports: [DashboardComponent],
        providers: [
        { provide: PushService, useValue: pushServiceStub() },
          provideRouter([]),
          { provide: ExperienceService, useValue: experienceServiceStub({ refresh }) },
          { provide: AuthService, useValue: { profile: signal({ display_name: 'Me', avatar_url: null }) } },
          { provide: FriendsService, useValue: friendsServiceStub() },
          { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
          {
            provide: NotificationsService,
            useValue: {
            refresh: () => undefined,
              notifications: signal([]),
              unreadCount: signal(0),
              loadFailed: signal(false),
              load: () => Promise.resolve(),
              markRead: () => Promise.resolve(),
              markAllRead: () => Promise.resolve(),
              dismiss: () => Promise.resolve(true),
            },
          },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(DashboardComponent);
      fixture.detectChanges();

      expect(refresh).toHaveBeenCalled();
    });
  });
});
