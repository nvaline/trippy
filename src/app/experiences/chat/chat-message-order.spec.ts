import { BlocksService } from '../../friends/blocks.service';
import { blocksServiceStub } from '../../../testing/store-stubs';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ExperienceChatStore } from './experience-chat.store';
import { ExperienceContext } from '../shell/experience-context';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';

/**
 * Live order and reloaded order must agree (F-117).
 *
 * The realtime INSERT handler appended without sorting, on the reasoning that
 * "realtime only ever delivers newer messages, so a plain append is correct".
 * Delivery order is not commit order: two messages committing close together
 * arrive in whichever order the channel hands them over — **measured 5 ms
 * apart** — while the fetch sorts by `created_at`. So the thread you were
 * watching and the same thread after a reload disagreed, and the one that
 * looked wrong was the live one.
 *
 * These drive the store's realtime callback directly, because that callback is
 * where the bug lived; a test of `mergeRows` alone passes against the broken
 * code, since the fetch path always sorted.
 */
describe('ExperienceChatStore — message order (F-117)', () => {
  let store: ExperienceChatStore;
  /** The registered `postgres_changes` INSERT handler. */
  let onInsert: ((payload: { new: Record<string, unknown> }) => void) | null;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700', role: 'member' as const };

  function row(id: string, createdAt: string) {
    return {
      id,
      body: id,
      author_id: 'me',
      created_at: createdAt,
      itinerary_item_id: null,
      itinerary_item_deleted_by: null,
      itinerary_item_deleted_at: null,
    };
  }

  function supabaseStub() {
    const channel: Record<string, unknown> = {};
    Object.assign(channel, {
      on: (
        _event: string,
        filter: { event?: string; table?: string },
        handler: (p: { new: Record<string, unknown> }) => void,
      ) => {
        // Matched by table as well as event: the store also binds INSERT on
        // chat_message_reactions over this same channel, and a bare
        // event-only match would capture whichever binding registers last.
        if (filter?.event === 'INSERT' && filter?.table === 'chat_messages') onInsert = handler;
        return channel;
      },
      subscribe: () => channel,
    });

    const builder: Record<string, unknown> = {};
    Object.assign(builder, {
      select: () => builder,
      eq: () => builder,
      lt: () => builder,
      order: () => builder,
      limit: () => builder,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    });

    return {
      rowGoneAt: signal(0),
      client: { channel: () => channel, from: () => builder, removeChannel: () => Promise.resolve() },
    };
  }

  const ids = () => store.messages().map((m) => m.id);

  beforeEach(() => {
    onInsert = null;
    TestBed.configureTestingModule({
      providers: [
        { provide: BlocksService, useValue: blocksServiceStub() },
        ExperienceChatStore,
        { provide: SupabaseService, useValue: supabaseStub() },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'exp-1',
            experience: { id: 'exp-1', name: 'Tahoe', members: [me] },
            resolveAuthorOrNull: () => me,
            isMe: () => true,
          },
        },
      ],
    });
    store = TestBed.inject(ExperienceChatStore);
  });

  it('registers a realtime INSERT handler, so the specs below test the real path', () => {
    expect(onInsert).not.toBeNull();
  });

  it('carries travel_plan_id through the realtime mapping (PR B)', () => {
    // The travel card keys on this field; a system line arriving over the
    // channel with it dropped would render as a plain pill on every open tab
    // while a reload showed the card — the F-146 delete-column shape again.
    onInsert!({ new: { ...row('t1', '2026-08-08T10:00:00.000Z'), author_id: null, travel_plan_id: 'tp-9' } });

    expect(store.messages()[0].travelPlanId).toBe('tp-9');
  });

  it('keeps chronological order when two messages arrive out of order', () => {
    // The measured case: committed 5 ms apart, delivered newest-first.
    onInsert!({ new: row('later', '2026-08-08T10:00:00.005Z') });
    onInsert!({ new: row('earlier', '2026-08-08T10:00:00.000Z') });

    expect(ids()).toEqual(['earlier', 'later']);
  });

  it('agrees with what a reload would show', () => {
    // The property that actually matters: the live thread and the fetched
    // thread are the same sequence, not merely each internally consistent.
    onInsert!({ new: row('c', '2026-08-08T10:00:00.020Z') });
    onInsert!({ new: row('a', '2026-08-08T10:00:00.000Z') });
    onInsert!({ new: row('b', '2026-08-08T10:00:00.010Z') });

    const live = ids();
    const reloaded = [...store.messages()]
      .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
      .map((m) => m.id);

    expect(live).toEqual(reloaded);
  });

  it('leaves an in-order arrival exactly where it was', () => {
    // The common case must not be disturbed by the fix.
    onInsert!({ new: row('a', '2026-08-08T10:00:00.000Z') });
    onInsert!({ new: row('b', '2026-08-08T10:00:00.010Z') });
    onInsert!({ new: row('c', '2026-08-08T10:00:00.020Z') });

    expect(ids()).toEqual(['a', 'b', 'c']);
  });

  it('is stable for messages sharing a millisecond', () => {
    // createdAt is a JS Date — milliseconds — while Postgres stores
    // microseconds, so a collision here is reachable. Without the id tiebreak
    // the two would be free to swap between renders, which is worse than the
    // bug being fixed: messages would visibly reorder while being read.
    onInsert!({ new: row('zzz', '2026-08-08T10:00:00.000Z') });
    onInsert!({ new: row('aaa', '2026-08-08T10:00:00.000Z') });
    const first = ids();

    onInsert!({ new: row('mmm', '2026-08-08T10:00:00.001Z') });

    expect(ids().slice(0, 2)).toEqual(first);
    expect(first).toEqual(['aaa', 'zzz']);
  });

  it('still ignores a duplicate delivery', () => {
    // Realtime can redeliver; sorting must not turn that into a double render.
    onInsert!({ new: row('a', '2026-08-08T10:00:00.000Z') });
    onInsert!({ new: row('a', '2026-08-08T10:00:00.000Z') });

    expect(ids()).toEqual(['a']);
  });
});
