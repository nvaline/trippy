import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ItineraryStore } from './itinerary.store';
import { ExperienceContext } from '../shell/experience-context';

/**
 * F-145's client half. `itinerary-edit.mjs` proves the database refuses the
 * columns it should; this proves the store in front of it behaves — which the
 * probes cannot see, and which nobody has clicked, because signing a browser
 * in needs a password.
 *
 * The two interesting behaviours are both ones a passing probe would miss:
 * an item must not be treated as conflicting with *itself* (or every edit
 * offers to delete the event being edited), and a zero-row update must be
 * caught rather than trusted — PostgREST answers an RLS-filtered UPDATE with
 * 204, so a refusal and a success are the same status code.
 */
describe('ItineraryStore — editing an item (F-145)', () => {
  const MINE = 'u1';

  /** One row in the shape loadItinerary() selects. */
  function row(id: string, startTime: string, endTime: string, attending = true) {
    return {
      id,
      title: `event ${id}`,
      item_date: '2026-08-11',
      start_time: startTime,
      end_time: endTime,
      is_private: false,
      created_by: MINE,
      source_idea_id: null,
      itinerary_item_attendees: attending ? [{ id: `a-${id}`, user_id: MINE, status: 'accepted' }] : [],
    };
  }

  let update: jasmine.Spy;
  let updateResult: { data: { id: string }[] | null; error: { message: string } | null };
  let store: ItineraryStore;

  function setup(rows: ReturnType<typeof row>[]): ItineraryStore {
    updateResult = { data: [{ id: 'i1' }], error: null };
    update = jasmine.createSpy('update').and.callFake(() => ({
      eq: () => ({ select: () => Promise.resolve(updateResult) }),
    }));

    const from = () => ({
      select: () => ({
        eq: () => ({
          order: () => ({ order: () => Promise.resolve({ data: rows, error: null }) }),
        }),
      }),
      update,
    });

    TestBed.configureTestingModule({
      providers: [
        ItineraryStore,
        { provide: SupabaseService, useValue: { client: { from, rpc: () => Promise.resolve({ data: null, error: null }) } } },
        { provide: AuthService, useValue: { userId: () => MINE } },
        {
          provide: ExperienceContext,
          useValue: {
            experience: { id: 'e1', members: [], startDate: '2026-08-11', endDate: '2026-08-13' },
            days: () => ['2026-08-11', '2026-08-12', '2026-08-13'],
            isMe: (m: { id: string }) => m.id === MINE,
            me: () => ({ id: MINE, initials: 'U1', color: 'bg-indigo-500', role: 'member' as const }),
            resolveAuthor: (id: string) => ({ id, initials: id.toUpperCase(), color: 'bg-indigo-500' }),
          },
        },
      ],
    });

    return TestBed.inject(ItineraryStore);
  }

  it('saves straight away when nothing else overlaps', async () => {
    store = setup([row('i1', '09:00:00', '10:00:00')]);
    await Promise.resolve();

    store.editItem('i1', '2026-08-11', '11:00', '12:00', 'renamed');
    await Promise.resolve();

    expect(store.pendingConflict()).toBeNull();
    expect(update).toHaveBeenCalledWith({
      title: 'renamed',
      item_date: '2026-08-11',
      start_time: '11:00',
      end_time: '12:00',
    });
  });

  it('does not treat the item being edited as its own conflict', async () => {
    // The item is on the calendar and the user attends it, so without the
    // self-exclusion every edit — even a pure retitle — would prompt to
    // delete the very event being saved.
    store = setup([row('i1', '09:00:00', '10:00:00')]);
    await Promise.resolve();

    store.editItem('i1', '2026-08-11', '09:00', '10:00', 'just a new title');
    await Promise.resolve();

    expect(store.pendingConflict()).toBeNull();
    expect(update).toHaveBeenCalled();
  });

  it('routes to the conflict prompt when it overlaps a different attended event', async () => {
    store = setup([row('i1', '09:00:00', '10:00:00'), row('i2', '14:00:00', '15:00:00')]);
    await Promise.resolve();

    store.editItem('i1', '2026-08-11', '14:30', '15:30', 'moved onto i2');
    await Promise.resolve();

    const pending = store.pendingConflict();
    expect(pending?.kind).toBe('edit');
    expect(pending?.conflicts.map((c) => c.id)).toEqual(['i2']);
    // Nothing is written until the user answers the prompt.
    expect(update).not.toHaveBeenCalled();
  });

  it('ignores an overlap with an event the user is not attending', async () => {
    store = setup([row('i1', '09:00:00', '10:00:00'), row('i2', '14:00:00', '15:00:00', false)]);
    await Promise.resolve();

    store.editItem('i1', '2026-08-11', '14:30', '15:30', 'moved');
    await Promise.resolve();

    expect(store.pendingConflict()).toBeNull();
    expect(update).toHaveBeenCalled();
  });

  it('patches local state and leaves edit mode once the write lands', async () => {
    store = setup([row('i1', '09:00:00', '10:00:00')]);
    await Promise.resolve();
    store.selectItineraryItem('i1');
    store.startEditingSelectedItem();

    store.editItem('i1', '2026-08-12', '11:00', '12:00', 'renamed');
    await Promise.resolve();
    await Promise.resolve();

    const item = store.itinerary().find((i) => i.id === 'i1')!;
    expect(item.title).toBe('renamed');
    expect(item.date).toBe('2026-08-12');
    expect(item.startTime).toBe('11:00');
    expect(store.editingItemId()).toBeNull();
    expect(store.itineraryError()).toBeNull();
  });

  it('reports a zero-row update instead of showing the edit as saved', async () => {
    // The RLS-refused and already-deleted cases both arrive as 204 with an
    // empty body. Trusting the status would leave the UI showing a title the
    // database never accepted (the F-112 shape).
    store = setup([row('i1', '09:00:00', '10:00:00')]);
    await Promise.resolve();
    updateResult = { data: [], error: null };

    store.editItem('i1', '2026-08-11', '11:00', '12:00', 'renamed');
    await Promise.resolve();
    await Promise.resolve();

    expect(store.itineraryError()).toContain('may have been deleted');
    expect(store.itinerary().find((i) => i.id === 'i1')!.title).toBe('event i1');
  });

  it('keeps the user in edit mode when the write fails, so the typing survives', async () => {
    store = setup([row('i1', '09:00:00', '10:00:00')]);
    await Promise.resolve();
    store.selectItineraryItem('i1');
    store.startEditingSelectedItem();
    updateResult = { data: null, error: { message: 'network' } };

    store.editItem('i1', '2026-08-11', '11:00', '12:00', 'renamed');
    await Promise.resolve();
    await Promise.resolve();

    expect(store.editingItemId()).toBe('i1');
    expect(store.itineraryError()).toBeTruthy();
  });
});
