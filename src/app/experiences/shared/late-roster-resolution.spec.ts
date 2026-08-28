import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceMember } from '../../dashboard/experience';
import { ChatTabComponent } from '../chat/chat-tab.component';
import { IdeasTabComponent } from '../ideas/ideas-tab.component';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { IdeasStore } from '../ideas/ideas.store';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceContext } from '../shell/experience-context';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { DepartedProfiles } from '../shell/departed-profiles';
import { BlocksService } from '../../friends/blocks.service';
import {
  blocksServiceStub,
  experienceChatStoreStub,
  itineraryStoreStub,
  timelinePhotoStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * Chat, ideas and the itinerary name people the roster learns about late
 * (F-294) — the same defect F-293 fixed for expenses, three more times.
 *
 * Each of these stores used to call `context.resolveAuthor(...)` inside the
 * `.map()` that writes its signal, so a row built while the roster was
 * mid-refresh kept the synchronous "Unknown user" / "?" placeholder for the
 * store's whole life — chat's store outlives tab switches, so "forever" is
 * literal there. The rows now carry raw ids and the name is resolved where it
 * is rendered, which re-evaluates when the roster lands.
 *
 * The mould is `expenses-late-roster.spec.ts`, and the same warning applies:
 * every other suite for these surfaces stubs a roster that already contains
 * everyone, so the placeholder branch never runs. These start with the author
 * absent and add them — the real sequence since F-285 made the roster and the
 * content refresh as independent fetches.
 */
describe('late-arriving rosters resolve where they render (F-294)', () => {
  const me: ExperienceMember = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' };
  const late: ExperienceMember = {
    id: 'late',
    displayName: 'Dev One',
    initials: 'DE',
    color: 'bg-indigo-500',
    role: 'member',
  };

  /** The roster this render sees. Mutable, because arriving late is the point. */
  let members: ReturnType<typeof signal<ExperienceMember[]>>;

  /** The real resolver's two branches that matter: the roster, or a synchronous placeholder. */
  const contextStub = () => ({
    experienceId: 'e1',
    get experience() {
      return { id: 'e1', name: 'Tahoe', members: members() };
    },
    isMe: (m: { id: string }) => m.id === 'me',
    isOrganiser: () => false,
    me: () => me,
    resolveAuthor: (id: string): ExperienceMember =>
      members().find((m) => m.id === id) ?? {
        id,
        displayName: 'Unknown user',
        initials: '?',
        color: 'bg-gray-400',
        role: 'member',
      },
  });

  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    members = signal<ExperienceMember[]>([me]);
  });

  describe('chat', () => {
    let fixture: ComponentFixture<ChatTabComponent>;

    beforeEach(async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [ChatTabComponent],
        providers: [
          provideRouter([]),
          {
            provide: ExperienceChatStore,
            useValue: experienceChatStoreStub({
              messages: signal([
                {
                  id: 'm1',
                  authorId: 'late',
                  text: 'hello from the road',
                  createdAt: new Date('2026-08-15T12:00:00Z'),
                  itineraryItemId: null,
                  itineraryItemDeletedById: null,
                  itineraryItemDeletedAt: null,
      travelPlanId: null,
                  deletedById: null,
                  deletedAt: null,
                },
              ]),
            }),
          },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
          { provide: ExperienceContext, useValue: contextStub() },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub() },
        ],
      }).compileComponents();

      fixture = TestBed.createComponent(ChatTabComponent);
      fixture.detectChanges();
    });

    it('shows the placeholder while the author is genuinely unknown', () => {
      // Asserted so the correction below cannot pass vacuously.
      const avatar = fixture.nativeElement.querySelector('[title]') as HTMLElement;
      expect(avatar.getAttribute('title')).toBe('Unknown user');
      expect(avatar.textContent!.trim()).toBe('?');
    });

    it('names the author once the roster catches up, without re-loading', () => {
      // No new message, no reload — only the roster arriving. The store's copy
      // of the message never changes; the template re-resolves.
      members.set([me, late]);
      fixture.detectChanges();

      const avatar = fixture.nativeElement.querySelector('[title]') as HTMLElement;
      expect(avatar.getAttribute('title')).toBe('Dev One');
      expect(avatar.textContent!.trim()).toBe('DE');
    });
  });

  describe('ideas', () => {
    let fixture: ComponentFixture<IdeasTabComponent>;

    beforeEach(async () => {
      TestBed.resetTestingModule();
      await TestBed.configureTestingModule({
        imports: [IdeasTabComponent],
        providers: [
          provideRouter([]),
          {
            provide: IdeasStore,
            useValue: {
              refresh: () => undefined,
              sortedIdeas: signal([{ id: 'idea-1', text: 'Onsen day', suggestedById: 'late', votes: [] }]),
              ideasError: signal(null),
              ideasLoading: signal(false),
              deleteIdeaError: signal(null),
              addingIdea: signal(false),
              hasVoted: () => false,
              isVoting: () => false,
              isDeletingIdea: () => false,
              toggleVote: () => undefined,
              deleteIdea: () => Promise.resolve(),
              itineraryItemIdForIdea: () => null,
              addIdea: () => Promise.resolve(true),
              addIdeaToItinerary: () => undefined,
            },
          },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
          { provide: ExperienceContext, useValue: { ...contextStub(), days: signal(['2026-08-20']) } },
          { provide: ItineraryStore, useValue: { selectItineraryItem: () => undefined } },
        ],
      }).compileComponents();

      fixture = TestBed.createComponent(IdeasTabComponent);
      fixture.detectChanges();
    });

    const text = (): string => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

    it('shows the placeholder while the suggester is genuinely unknown', () => {
      expect(text()).toContain('Suggested by Unknown user');
    });

    it('names the suggester once the roster catches up, without re-loading', () => {
      members.set([me, late]);
      fixture.detectChanges();

      expect(text()).toContain('Suggested by Dev One');
      expect(text()).not.toContain('Unknown user');
    });
  });

  describe('itinerary', () => {
    let store: ItineraryStore;

    beforeEach(async () => {
      // The real store, because attendingMembers/pendingAttendees are ITS
      // resolution seam — a stubbed store would prove nothing about it.
      const row = {
        id: 'item-1',
        title: 'Fushimi Inari',
        item_date: '2026-09-01',
        start_time: '09:00:00',
        end_time: '11:00:00',
        is_private: false,
        created_by: 'late',
        source_idea_id: null,
        itinerary_item_attendees: [{ id: 'a1', user_id: 'late', status: 'accepted' }],
      };

      const itineraryQuery: Record<string, unknown> = {};
      Object.assign(itineraryQuery, {
        select: () => itineraryQuery,
        eq: () => itineraryQuery,
        order: () => itineraryQuery,
        then: (resolve: (v: unknown) => unknown) => resolve({ data: [row], error: null }),
      });

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          ItineraryStore,
          { provide: BlocksService, useValue: blocksServiceStub() },
          {
            provide: SupabaseService,
            useValue: { rowGoneAt: { set: () => undefined }, client: { from: () => itineraryQuery } },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
          { provide: ExperienceContext, useValue: contextStub() },
        ],
      });

      store = TestBed.inject(ItineraryStore);
      await settle();
    });

    it('resolves attendees at call time, so a late roster corrects them', () => {
      const item = store.itinerary()[0];
      expect(store.attendingMembers(item).map((m) => m.displayName)).toEqual(['Unknown user']);

      members.set([me, late]);
      // Same store, same rows, no re-load — only the roster arriving.
      expect(store.attendingMembers(item).map((m) => m.displayName)).toEqual(['Dev One']);
    });
  });

  describe('the departed-profile fallback (photo-detail, F-294)', () => {
    // The shared machinery photo-detail delegates to. Its old private resolver
    // had NO lookup, so a departed or deleted-account commenter could never
    // become their real name or the "Deleted user" shell — this suite pins the
    // lookup landing, and the two ways it must not turn into a loop.
    let departed: DepartedProfiles;
    let fetches: string[];
    let profileRow: { id: string; display_name: string; avatar_url: null } | null;

    beforeEach(() => {
      fetches = [];
      profileRow = { id: 'ghost', display_name: 'Casey', avatar_url: null };

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          {
            provide: SupabaseService,
            useValue: {
              client: {
                from: () => ({
                  select: () => ({
                    eq: (_column: string, id: string) => ({
                      maybeSingle: () => {
                        fetches.push(id);
                        return Promise.resolve({ data: profileRow, error: null });
                      },
                    }),
                  }),
                }),
              },
            },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
        ],
      });

      departed = TestBed.inject(DepartedProfiles);
    });

    it('answers a placeholder synchronously, then the real profile once the lookup lands', async () => {
      expect(departed.resolve('ghost').displayName).toBe('Unknown user');

      await settle();
      expect(departed.resolve('ghost').displayName).toBe('Casey');
      expect(fetches).toEqual(['ghost']);
    });

    it('never fetches an id twice, even before the first lookup lands', async () => {
      departed.resolve('ghost');
      departed.resolve('ghost');
      await settle();
      departed.resolve('ghost');
      await settle();

      expect(fetches).toEqual(['ghost']);
    });

    it('leaves the placeholder for an id with no profile, without retrying', async () => {
      profileRow = null;

      expect(departed.resolve('nobody').displayName).toBe('Unknown user');
      await settle();
      expect(departed.resolve('nobody').displayName).toBe('Unknown user');
      await settle();

      expect(fetches).toEqual(['nobody']);
    });
  });
});
