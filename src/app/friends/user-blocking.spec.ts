import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { BlocksService } from './blocks.service';
import { FriendsService } from './friends.service';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceContext } from '../experiences/shell/experience-context';
import { ExperienceChatStore } from '../experiences/chat/experience-chat.store';
import { IdeasStore } from '../experiences/ideas/ideas.store';
import { ItineraryStore } from '../experiences/itinerary/itinerary.store';
import { TimelinePhotoStore } from '../experiences/timeline/timeline-photo.store';
import { SignedUrlCache } from '../experiences/shared/signed-url-cache';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { blocksServiceStub, itineraryStoreStub } from '../../testing/store-stubs';

/**
 * User blocking (store roadmap AS-10 — Apple guideline 1.2's unconditional
 * requirement), asserted at every seam it touches.
 *
 * The design under test: a global directed `user_blocks` table feeding a root
 * BlocksService, with content filtered OUT at the stores' computed seams —
 * chat, timeline, ideas, comments — and new interactions (friend requests,
 * experience invites) filtered at the services. Deliberately client-side
 * rather than an RLS rewrite; the schema comment on `user_blocks` records the
 * tradeoff, and the e2e suite pins the server-side half of the boundary.
 *
 * The assertions that matter most are the reactive ones: a block landing
 * MID-SESSION must remove content already on screen, and a realtime arrival
 * from a blocked author must be filtered by the same line that filters
 * fetches — a filter applied only at map time would pass every fetch spec and
 * still leak through the live channel.
 */
describe('user blocking (AS-10)', () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  describe('BlocksService', () => {
    let service: BlocksService;
    let selects: number;
    let rows: { blocked_id: string; created_at: string; profiles: { id: string; display_name: string } | null }[];

    function supabaseStub() {
      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: () => query,
        order: () => query,
        insert: () => Promise.resolve({ error: null }),
        delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        then: (resolve: (v: unknown) => unknown) => {
          selects += 1;
          return resolve({ data: rows, error: null });
        },
      });
      return { client: { from: () => query } };
    }

    beforeEach(async () => {
      selects = 0;
      rows = [
        {
          blocked_id: 'u2',
          created_at: '2026-08-15T00:00:00Z',
          profiles: { id: 'u2', display_name: 'Dana' },
        },
      ];

      TestBed.configureTestingModule({
        providers: [
          BlocksService,
          { provide: SupabaseService, useValue: supabaseStub() },
          { provide: AuthService, useValue: { userId: () => 'me' } },
        ],
      });
      service = TestBed.inject(BlocksService);
      await settle();
    });

    it('loads the block list once at construction and derives the id set', () => {
      expect(selects).toBe(1);
      expect(service.blocked().map((person) => person.displayName)).toEqual(['Dana']);
      expect(service.blockedIds().has('u2')).toBeTrue();
      expect(service.isBlocked('u2')).toBeTrue();
      expect(service.isBlocked('u3')).toBeFalse();
    });

    it('block() and unblock() re-read rather than patching', async () => {
      const before = selects;
      await service.block('u3');
      expect(selects).withContext('block re-reads').toBe(before + 1);

      await service.unblock('u2');
      expect(selects).withContext('unblock re-reads').toBe(before + 2);
    });

    it('a failed refresh keeps the previous list', async () => {
      // Clearing on error would UNHIDE everything blocking exists to hide,
      // over a network blip — the one failure direction this service must
      // not have.
      const loaded = service.blocked().length;
      rows = null as never;
      await service.load();

      expect(service.loadFailed()).toBeTrue();
      expect(service.blocked().length).toBe(loaded);
    });
  });

  describe('the chat seam', () => {
    let store: ExperienceChatStore;
    let blockedIds: ReturnType<typeof signal<ReadonlySet<string>>>;
    let realtimeInsert: ((payload: { new: unknown }) => void) | null;

    const row = (id: string, authorId: string | null, body = 'hi') => ({
      id,
      body,
      author_id: authorId,
      created_at: `2026-08-15T00:00:0${id.slice(-1)}Z`,
      deleted_at: null,
      deleted_by: null,
      itinerary_item_id: null,
      itinerary_item_deleted_by: null,
      itinerary_item_deleted_at: null,
    });

    beforeEach(async () => {
      blockedIds = signal<ReadonlySet<string>>(new Set());
      realtimeInsert = null;

      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        // Used only by loadReactionsFor's chat_message_reactions select; this
        // suite doesn't exercise reactions, so an empty result is enough to
        // keep the call from throwing.
        in: () => ({ then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }) }),
        then: (resolve: (v: unknown) => unknown) =>
          resolve({ data: [row('m1', 'ada'), row('m2', 'grace'), row('m3', null, 'system note')], error: null }),
      });

      const channel = {
        on: (
          _event: string,
          filter: { event: string; table?: string },
          handler: (payload: { new: unknown }) => void,
        ) => {
          // Matched by table as well as event: the store also binds INSERT on
          // chat_message_reactions over this same channel, registered after
          // chat_messages', which would otherwise overwrite the captured
          // handler this suite needs.
          if (filter.event === 'INSERT' && filter.table === 'chat_messages') {
            realtimeInsert = handler;
          }
          return channel;
        },
        subscribe: () => channel,
      };

      TestBed.configureTestingModule({
        providers: [
          ExperienceChatStore,
          {
            provide: SupabaseService,
            useValue: { client: { from: () => query, channel: () => channel, removeChannel: () => Promise.resolve() } },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'e1', members: [] },
              resolveAuthorOrNull: (id: string | null) =>
                id === null ? null : { id, displayName: id, initials: '??', color: 'bg-gray-400', role: 'member' },
            },
          },
        ],
      });

      store = TestBed.inject(ExperienceChatStore);
      await settle();
    });

    it('filters a blocked author out of an already-loaded thread, live', () => {
      expect(store.messages().length).withContext('all three load unblocked').toBe(3);

      blockedIds.set(new Set(['ada']));
      expect(store.messages().map((m) => m.id))
        .withContext('the block lands mid-session, no reload')
        .toEqual(['m2', 'm3']);

      blockedIds.set(new Set());
      expect(store.messages().length).withContext('unblocking restores the thread').toBe(3);
    });

    it('filters a realtime arrival from a blocked author with the same line', () => {
      blockedIds.set(new Set(['ada']));
      expect(realtimeInsert).withContext('the INSERT handler was captured').toBeTruthy();

      realtimeInsert!({ new: row('m4', 'ada', 'you cannot see this') });
      expect(store.messages().some((m) => m.id === 'm4')).toBeFalse();

      realtimeInsert!({ new: row('m5', 'grace', 'you can see this') });
      expect(store.messages().some((m) => m.id === 'm5')).toBeTrue();
    });

    it('system messages always pass — the trip speaking, not a person', () => {
      blockedIds.set(new Set(['ada', 'grace']));
      expect(store.messages().map((m) => m.id)).toEqual(['m3']);
    });
  });

  describe('the ideas seam', () => {
    it('sortedIdeas drops blocked suggesters, reactively', async () => {
      const blockedIds = signal<ReadonlySet<string>>(new Set());
      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: () => query,
        eq: () => query,
        order: () => query,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: [
              { id: 'i1', body: 'Onsen', suggested_by: 'ada', idea_votes: [] },
              { id: 'i2', body: 'Karaoke', suggested_by: 'grace', idea_votes: [{ user_id: 'me' }] },
            ],
            error: null,
          }),
      });

      TestBed.configureTestingModule({
        providers: [
          IdeasStore,
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: SupabaseService, useValue: { client: { from: () => query } } },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'e1', members: [] },
              resolveAuthor: (id: string) => ({ id, displayName: id, initials: '??', color: 'bg-x', role: 'member' }),
              me: () => ({ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-x', role: 'member' }),
            },
          },
        ],
      });

      const store = TestBed.inject(IdeasStore);
      await settle();

      expect(store.sortedIdeas().length).toBe(2);

      blockedIds.set(new Set(['ada']));
      expect(store.sortedIdeas().map((idea) => idea.id)).toEqual(['i2']);
    });
  });

  describe('the timeline seam', () => {
    it('photos from a blocked uploader vanish and return with the block', async () => {
      const blockedIds = signal<ReadonlySet<string>>(new Set());
      const query: Record<string, unknown> = {};
      Object.assign(query, {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: [
              { id: 'p1', storage_path: 'e1/a.jpg', thumb_path: null, caption: null, uploaded_by: 'ada', created_at: '2026-08-15T00:00:01Z', media_type: 'photo' },
              { id: 'p2', storage_path: 'e1/b.jpg', thumb_path: null, caption: null, uploaded_by: 'me', created_at: '2026-08-15T00:00:02Z', media_type: 'photo' },
            ],
            error: null,
          }),
      });

      TestBed.configureTestingModule({
        providers: [
          TimelinePhotoStore,
          { provide: SupabaseService, useValue: { client: { from: () => query } } },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
          { provide: SignedUrlCache, useValue: { signAll: async (paths: string[]) => paths.map((p) => `signed:${p}`) } },
          { provide: ExperienceContext, useValue: { experience: { id: 'e1', members: [] } } },
        ],
      });

      const store = TestBed.inject(TimelinePhotoStore);
      await settle();

      expect(store.photos().length).toBe(2);

      blockedIds.set(new Set(['ada']));
      expect(store.photos().map((photo) => photo.id)).toEqual(['p2']);
    });
  });

  describe('new interactions are refused', () => {
    it('an experience invite from a blocked user stops appearing, and survives underneath', async () => {
      const blockedIds = signal<ReadonlySet<string>>(new Set());
      const rpc = () =>
        Promise.resolve({
          data: [
            {
              invite_id: 'i1',
              experience_id: 'e1',
              experience_name: 'Kyoto',
              invited_by: 'ada',
              invited_by_name: 'Ada',
              created_at: '2026-08-15T00:00:00Z',
            },
          ],
          error: null,
        });

      TestBed.configureTestingModule({
        providers: [
          MemberInvitesService,
          { provide: SupabaseService, useValue: { client: { rpc } } },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
        ],
      });

      const service = TestBed.inject(MemberInvitesService);
      await settle();

      expect(service.myInvites().length).toBe(1);

      blockedIds.set(new Set(['ada']));
      expect(service.myInvites().length).withContext('hidden while blocked').toBe(0);

      blockedIds.set(new Set());
      expect(service.myInvites().length).withContext('unblocking reveals the still-pending invite').toBe(1);
    });

    it('a friend request from a blocked user stops appearing; the friends list itself is never filtered', async () => {
      const blockedIds = signal<ReadonlySet<string>>(new Set(['ada']));
      const friendships: Record<string, unknown> = {};
      Object.assign(friendships, {
        select: () => friendships,
        or: () => friendships,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: [
              { id: 'f1', user_id_1: 'ada', user_id_2: 'me', status: 'pending', requested_by: 'ada', created_at: '2026-08-15T00:00:00Z', responded_at: null },
              { id: 'f2', user_id_1: 'grace', user_id_2: 'me', status: 'accepted', requested_by: 'me', created_at: '2026-08-01T00:00:00Z', responded_at: '2026-08-02T00:00:00Z' },
            ],
            error: null,
          }),
      });
      const profiles: Record<string, unknown> = {};
      Object.assign(profiles, {
        select: () => profiles,
        in: () => profiles,
        then: (resolve: (v: unknown) => unknown) =>
          resolve({
            data: [
              { id: 'ada', display_name: 'Ada', avatar_url: null },
              { id: 'grace', display_name: 'Grace', avatar_url: null },
            ],
            error: null,
          }),
      });

      TestBed.configureTestingModule({
        providers: [
          FriendsService,
          { provide: SupabaseService, useValue: { client: { from: (t: string) => (t === 'profiles' ? profiles : friendships) } } },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
        ],
      });

      const service = TestBed.inject(FriendsService);
      await settle();

      expect(service.incomingRequests().length).withContext("Ada's pending request is hidden").toBe(0);
      // Block ≠ unfriend: a blocked FRIEND stays manageable. Grace isn't
      // blocked here; the point is the list is asReadonly, unfiltered.
      expect(service.friends().length).toBe(1);

      blockedIds.set(new Set());
      expect(service.incomingRequests().length).withContext('unblock reveals the request').toBe(1);
    });
  });
});
