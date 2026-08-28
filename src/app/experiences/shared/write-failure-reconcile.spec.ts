import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { IdeasStore } from '../ideas/ideas.store';
import { itineraryStoreStub } from '../../../testing/store-stubs';

/**
 * A failed write says what happened AND reconciles what it left on screen
 * (F-287).
 *
 * Twenty write-path handlers across these stores set `"… Try again."` without
 * looking at the error and returned without re-reading, so the user got advice
 * that could not work beside state showing the opposite of the truth.
 *
 * The flagship needs no race to reach. A member has the itinerary open showing
 * **Join**; somebody else invites them to that item — `itinerary_item_attendees`
 * is not in the realtime publication and nothing refreshes until the tab is
 * re-entered — and pressing Join collides on
 * `(itinerary_item_id, user_id)`. Before this, the message said "Try again" and
 * the button stayed **Join** while the database read `status='pending'`, for
 * every retry, for ever.
 *
 * Two halves are asserted separately at each site, because either alone is still
 * broken: the *message* must stop inviting a doomed retry, and the *re-read*
 * must make the page agree with it. The re-read is the half that was missing
 * from the whole directory — including the seven handlers that already had the
 * message right.
 *
 * `supabase-error.spec.ts` owns which codes mean what; these specs own the
 * wiring.
 */
describe('a failed write reconciles what it left on screen (F-287)', () => {
  /** The shape Supabase returns for a Postgres error. */
  function pgError(code: string, message: string) {
    return { code, message, details: null, hint: null };
  }

  const UNIQUE_ATTENDEE = pgError(
    '23505',
    'duplicate key value violates unique constraint "itinerary_item_attendees_itinerary_item_id_user_id_key"',
  );
  const UNIQUE_VOTE = pgError(
    '23505',
    'duplicate key value violates unique constraint "idea_votes_idea_id_user_id_key"',
  );
  /** A dropped connection: nothing about our rows changed, so nothing should be re-read. */
  const NETWORK = pgError('08006', 'connection failure');

  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  describe('itinerary — joining an event somebody already invited you to', () => {
    let store: ItineraryStore;
    let reads: number;
    let writeError: unknown;

    function build(): ItineraryStore {
      reads = 0;
      writeError = null;

      // One event, nobody attending — the state a member is looking at when
      // the Join button is on screen.
      const row = {
        id: 'item-1',
        title: 'Fushimi Inari',
        item_date: '2026-09-01',
        start_time: '09:00:00',
        end_time: '11:00:00',
        is_private: false,
        created_by: 'organiser',
        source_idea_id: null,
        itinerary_item_attendees: [],
      };

      const itineraryQuery: Record<string, unknown> = {};
      Object.assign(itineraryQuery, {
        select: () => itineraryQuery,
        eq: () => itineraryQuery,
        order: () => itineraryQuery,
        then: (resolve: (v: unknown) => unknown) => {
          reads += 1;
          return resolve({ data: [row], error: null });
        },
      });

      const attendees = {
        insert: () => ({
          select: () => ({ single: () => Promise.resolve({ data: null, error: writeError }) }),
        }),
      };

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          ItineraryStore,
          {
            provide: SupabaseService,
            useValue: {
              rowGoneAt: { set: () => undefined },
              client: {
                from: (table: string) => (table === 'itinerary_item_attendees' ? attendees : itineraryQuery),
              },
            },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'e1', members: [] },
              me: () => ({ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' }),
              resolveAuthor: (id: string) => ({ id, displayName: id }),
            },
          },
        ],
      });

      return TestBed.inject(ItineraryStore);
    }

    beforeEach(async () => {
      store = build();
      await settle();
    });

    it('stops telling you to retry something that already happened', async () => {
      writeError = UNIQUE_ATTENDEE;
      store.selectedItemId.set('item-1');
      store.joinSelectedItem();
      await settle();

      const message = store.itineraryError();
      expect(message).withContext('a message is still shown').toBeTruthy();
      expect(message).not.toContain('Try again');
      expect(message).toContain('already');
    });

    it('re-reads, so the button stops offering what the server just refused', async () => {
      const before = reads;
      writeError = UNIQUE_ATTENDEE;
      store.selectedItemId.set('item-1');
      store.joinSelectedItem();
      await settle();

      expect(reads).withContext('the itinerary was re-read').toBeGreaterThan(before);
    });

    it('does not re-read when the failure says nothing about our state', async () => {
      // A dropped connection would fail the re-read identically, so firing one
      // is a wasted request on a page that is already correct.
      const before = reads;
      writeError = NETWORK;
      store.selectedItemId.set('item-1');
      store.joinSelectedItem();
      await settle();

      expect(reads).withContext('no re-read for a network failure').toBe(before);
      expect(store.itineraryError()).toContain('Try again');
    });
  });

  describe('ideas — voting from a second tab', () => {
    let store: IdeasStore;
    let reads: number;
    let writeError: unknown;

    function build(): IdeasStore {
      reads = 0;
      writeError = null;

      const ideasQuery: Record<string, unknown> = {};
      Object.assign(ideasQuery, {
        select: () => ideasQuery,
        eq: () => ideasQuery,
        order: () => ideasQuery,
        then: (resolve: (v: unknown) => unknown) => {
          reads += 1;
          return resolve({ data: [], error: null });
        },
      });

      const votes = {
        insert: () => Promise.resolve({ error: writeError }),
        delete: () => ({ eq: () => ({ eq: () => Promise.resolve({ error: writeError }) }) }),
      };

      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
          IdeasStore,
          // IdeasStore reaches for ItineraryStore (promoting an idea to an
          // event), and the real one builds a Supabase client.
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          {
            provide: SupabaseService,
            useValue: { client: { from: (table: string) => (table === 'idea_votes' ? votes : ideasQuery) } },
          },
          { provide: AuthService, useValue: { userId: () => 'me' } },
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'e1', members: [] },
              me: () => ({ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' }),
              resolveAuthor: (id: string) => ({ id, displayName: id }),
            },
          },
        ],
      });

      return TestBed.inject(IdeasStore);
    }

    beforeEach(async () => {
      store = build();
      await settle();
    });

    it('names the collision and re-reads the votes', async () => {
      const before = reads;
      writeError = UNIQUE_VOTE;
      await store.toggleVote({ id: 'idea-1', text: 'Onsen', suggestedBy: 'me', votes: [] } as never);
      await settle();

      const message = store.ideasError();
      expect(message).not.toContain('Try again');
      expect(message).toContain('already');
      expect(reads).withContext('the ideas were re-read').toBeGreaterThan(before);
    });
  });
});
