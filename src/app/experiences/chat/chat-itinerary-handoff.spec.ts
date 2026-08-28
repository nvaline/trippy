import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { ExperienceContext } from '../shell/experience-context';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';

/**
 * Clicking a chat announcement for an item this store has never loaded (F-114).
 *
 * Chat is live and the itinerary tab is not. The `notify_chat_of_new_itinerary_item`
 * trigger posts "X added to the itinerary", realtime delivers it to an open
 * chat, and the itinerary list still holds whatever it fetched before the item
 * existed. `selectedItem` is a lookup into that list, so clicking set an id
 * that resolved to nothing — **no modal, no message, no error.** The
 * announcement was a promise the itinerary tab could not keep.
 *
 * The asymmetry is what made it a finding rather than a missing feature: the
 * *deletion* path was already handled well — the trigger tombstones the chat
 * row, the UPDATE arrives live, and clicking explains when and by whom. Only
 * the create path failed, and it failed silently.
 */
describe('ItineraryStore — selecting an item the list has never seen (F-114)', () => {
  let store: ItineraryStore;
  let fetched: string[];
  /** The row the server will return for a single-item fetch, or null. */
  let serverRow: Record<string, unknown> | null;
  /** Held open to test what happens mid-flight. */
  let holdFetch: boolean;
  let releaseFetch: (() => void) | null;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const };

  function row(id: string) {
    return {
      id,
      experience_id: 'exp-1',
      title: 'Ramen at Ichiran',
      item_date: '2026-08-10',
      start_time: '19:00',
      end_time: '20:00',
      created_by: 'me',
      is_private: false,
      source_idea_id: null,
      itinerary_item_attendees: [],
    };
  }

  function supabaseStub() {
    const builder: Record<string, unknown> = {};
    Object.assign(builder, {
      select: () => builder,
      eq: (_col: string, value: string) => {
        if (typeof value === 'string' && value.startsWith('item-')) fetched.push(value);
        return builder;
      },
      order: () => builder,
      single: async () => {
        if (holdFetch) {
          await new Promise<void>((resolve) => {
            releaseFetch = resolve;
          });
        }
        return serverRow ? { data: serverRow, error: null } : { data: null, error: { code: 'PGRST116' } };
      },
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });
    return { client: { from: () => builder }, rowGoneAt: signal(0) };
  }

  beforeEach(() => {
    fetched = [];
    serverRow = row('item-new');
    holdFetch = false;
    releaseFetch = null;

    TestBed.configureTestingModule({
      providers: [
        ItineraryStore,
        { provide: SupabaseService, useValue: supabaseStub() },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', members: [me], startDate: '2026-08-10', endDate: '2026-08-12' },
            days: () => ['2026-08-10'],
            isMe: (m: { id: string }) => m.id === 'me',
            resolveAuthor: () => me,
            me: () => me,
          },
        },
      ],
    });
    store = TestBed.inject(ItineraryStore);
    store.itinerary.set([]);
  });

  it('fetches an item that is not in the list, and opens it', async () => {
    await store.selectItineraryItem('item-new');

    expect(fetched).toContain('item-new');
    expect(store.selectedItem()?.title).toBe('Ramen at Ichiran');
    expect(store.selectedItemUnavailable()).toBeFalse();
  });

  it('adds the fetched item to the itinerary, not just to the modal', async () => {
    // "Added to the itinerary" is what the announcement said, so the grid had
    // better show it once the user has followed the link.
    await store.selectItineraryItem('item-new');

    expect(store.itinerary().map((i) => i.id)).toEqual(['item-new']);
  });

  it('does not fetch an item it already has', async () => {
    await store.selectItineraryItem('item-new');
    fetched.length = 0;

    await store.selectItineraryItem('item-new');

    expect(fetched).toEqual([]);
    expect(store.selectedItem()?.id).toBe('item-new');
  });

  it('says so when the item genuinely is not there', async () => {
    // Deleted between the announcement rendering and the click. Rendering
    // nothing at all is the finding; this is the alternative.
    serverRow = null;

    await store.selectItineraryItem('item-gone');

    expect(store.selectedItemUnavailable()).toBeTrue();
    expect(store.selectedItem()).toBeNull();
  });

  it('reports a loading state, so the click is never a no-op', async () => {
    holdFetch = true;
    const pending = store.selectItineraryItem('item-new');
    await Promise.resolve();

    expect(store.loadingSelectedItem()).toBeTrue();

    holdFetch = false;
    releaseFetch!();
    await pending;

    expect(store.loadingSelectedItem()).toBeFalse();
  });

  it('does not let a superseded fetch write over a newer selection', async () => {
    // The user clicks one announcement, then another before the first lands.
    // Without the guard the first fetch's verdict — including a spurious
    // "not found" — would apply to whatever is open now.
    serverRow = null;
    holdFetch = true;
    const first = store.selectItineraryItem('item-gone');
    await Promise.resolve();

    holdFetch = false;
    serverRow = row('item-other');
    await store.selectItineraryItem('item-other');
    releaseFetch!();
    await first;

    expect(store.selectedItem()?.id).toBe('item-other');
    expect(store.selectedItemUnavailable())
      .withContext('the older fetch must not mark the newer selection unavailable')
      .toBeFalse();
  });

  it('clears both states when the modal closes', async () => {
    serverRow = null;
    await store.selectItineraryItem('item-gone');
    expect(store.selectedItemUnavailable()).toBeTrue();

    store.closeItemModal();

    expect(store.selectedItemUnavailable()).toBeFalse();
    expect(store.loadingSelectedItem()).toBeFalse();
    expect(store.selectedItem()).toBeNull();
  });
});
