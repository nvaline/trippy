import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { ExperienceChatStore } from './experience-chat.store';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth.service';
import { ExperienceContext } from '../shell/experience-context';
import { PAGE_SIZE } from '../shared/page-query';

/**
 * The paging behaviour F-163 turns on, and the two subtleties that are easy to
 * get wrong: a reconnect backfill must not re-enable "load earlier" after the
 * user has already paged to the top, and the older-than cursor must be the raw
 * DB string, never a value derived from a Date.
 */
describe('ExperienceChatStore paging', () => {
  // Rows the fake DB hands back, newest-first, matching the store's query.
  let table: { id: string; created_at: string }[];
  const capturedCursors: (string | null)[] = [];
  let onSubscribe: ((status: string) => void) | null;

  function makeRow(id: string, createdAt: string) {
    return {
      id,
      body: id,
      author_id: null,
      created_at: createdAt,
      itinerary_item_id: null,
      itinerary_item_deleted_by: null,
      itinerary_item_deleted_at: null,
    };
  }

  /** A chainable query stub that records the .lt() cursor and applies the limit. */
  function query() {
    let cursor: string | null = null;
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order']) {
      builder[method] = () => builder;
    }
    builder['lt'] = (_col: string, value: string) => {
      cursor = value;
      return builder;
    };
    builder['limit'] = (n: number) => {
      capturedCursors.push(cursor);
      const rows = table
        .filter((r) => cursor === null || r.created_at < cursor)
        .slice(0, n)
        .map((r) => makeRow(r.id, r.created_at));
      return Promise.resolve({ data: rows, error: null });
    };
    return builder;
  }

  function build(): ExperienceChatStore {
    const client = {
      from: () => query(),
      channel: () => {
        const ch: Record<string, unknown> = {};
        ch['on'] = () => ch;
        ch['subscribe'] = (cb: (status: string) => void) => {
          onSubscribe = cb;
          return ch;
        };
        return ch;
      },
      removeChannel: () => Promise.resolve('ok'),
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        ExperienceChatStore,
        { provide: SupabaseService, useValue: { client } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'exp-1' },
            resolveAuthorOrNull: () => null,
          },
        },
      ],
    });
    return TestBed.inject(ExperienceChatStore);
  }

  beforeEach(() => {
    capturedCursors.length = 0;
    onSubscribe = null;
  });

  /**
   * Newest-first, so index 0 is the newest — the order the query returns.
   * m_k is timestamped base + k seconds, so higher k is newer and every value
   * is a valid ISO string.
   */
  function seed(count: number): void {
    const base = Date.parse('2026-08-04T00:00:00.000Z');
    table = Array.from({ length: count }, (_, i) => {
      const k = count - 1 - i;
      return { id: `m${k}`, created_at: new Date(base + k * 1000).toISOString() };
    });
  }

  async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
  }

  it('loads only the newest page and flags that older messages exist', async () => {
    seed(PAGE_SIZE + 20);
    const store = build();
    await settle();

    expect(store.messages().length).toBe(PAGE_SIZE);
    expect(store.hasOlder()).toBeTrue();
    // Newest at the end after the ascending sort.
    expect(store.messages().at(-1)?.id).toBe('m' + (PAGE_SIZE + 19));
  });

  it('has nothing older to load when the whole thread fits in a page', async () => {
    seed(10);
    const store = build();
    await settle();

    expect(store.messages().length).toBe(10);
    expect(store.hasOlder()).toBeFalse();
  });

  it('pages older with the raw created_at of the oldest loaded row as the cursor', async () => {
    seed(PAGE_SIZE + 20);
    // Newest-first, so the oldest row of the newest page is at PAGE_SIZE-1. The
    // store must cursor on this exact DB string rather than a value derived
    // from a ChatMessage.createdAt Date.
    const expectedCursor = table[PAGE_SIZE - 1].created_at;

    const store = build();
    await settle();
    capturedCursors.length = 0;

    await store.loadOlderMessages();
    await settle();

    expect(capturedCursors[0]).toBe(expectedCursor);
    expect(store.messages().length).toBe(PAGE_SIZE + 20);
    expect(store.hasOlder()).toBeFalse();
  });

  it('does not re-enable "load earlier" when a reconnect backfills after the user reached the top', async () => {
    seed(PAGE_SIZE + 20);
    const store = build();
    await settle();
    await store.loadOlderMessages();
    await settle();
    expect(store.hasOlder()).toBeFalse();

    // A reconnect fires the newest-window fetch again. It sees a full page and
    // must NOT conclude older rows exist — the user has already loaded them.
    onSubscribe?.('SUBSCRIBED');
    await settle();

    expect(store.hasOlder()).toBeFalse();
    expect(store.messages().length).toBe(PAGE_SIZE + 20);
  });
});
