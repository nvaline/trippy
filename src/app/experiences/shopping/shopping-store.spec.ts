import { TestBed } from '@angular/core/testing';
import { ShoppingStore } from './shopping.store';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';

/**
 * The store behind the shopping tab, exercised against a scripted client.
 *
 * The two behaviours that earn specs here are the ones the template cannot
 * show wrong: `myItems` (the Shop view's contents and order — a wrong filter
 * quietly shows someone another member's errands) and `setChecked` going
 * through the RPC (a refactor to a direct update would compile, pass the
 * template specs, and then fail in production against the column grant — the
 * probes would catch it, but a day later).
 */
describe('ShoppingStore', () => {
  let rpcCalls: { fn: string; args: unknown }[];
  let listRows: unknown[];
  let failLoad: boolean;

  const experience = { id: 'e1', name: 'Kyoto', members: [] };

  function client() {
    const query: Record<string, unknown> = {};
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      insert: () => query,
      single: () => Promise.resolve({ data: { id: 'new-list' }, error: null }),
      update: () => query,
      delete: () => query,
      then: (resolve: (v: unknown) => unknown) =>
        resolve(failLoad ? { data: null, error: { message: 'network' } } : { data: listRows, error: null }),
    });

    return {
      from: () => query,
      rpc: (fn: string, args: unknown) => {
        rpcCalls.push({ fn, args });
        return Promise.resolve({ error: null });
      },
    };
  }

  function build(): ShoppingStore {
    TestBed.configureTestingModule({
      providers: [
        ShoppingStore,
        { provide: SupabaseService, useValue: { client: client() } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        { provide: ExperienceContext, useValue: { experience } },
      ],
    });
    return TestBed.inject(ShoppingStore);
  }

  const settle = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    rpcCalls = [];
    failLoad = false;
    listRows = [
      {
        id: 'l1',
        name: 'General',
        created_by: 'me',
        shopping_items: [
          { id: 'i1', name: 'paper towels', added_by: 'me', assigned_to: 'me', quantity: 2, unit: 'pack', checked_at: null, checked_by: null, created_at: '2026-08-10T01:00:00Z' },
          { id: 'i2', name: 'charcoal', added_by: 'other', assigned_to: 'other', quantity: null, unit: null, checked_at: null, checked_by: null, created_at: '2026-08-10T02:00:00Z' },
        ],
      },
      {
        id: 'l2',
        name: 'Saturday dinner',
        created_by: 'other',
        shopping_items: [
          { id: 'i3', name: 'chicken', added_by: 'other', assigned_to: 'me', quantity: 2.5, unit: 'lb', checked_at: '2026-08-10T03:00:00Z', checked_by: 'me', created_at: '2026-08-10T03:00:00Z' },
          { id: 'i4', name: 'apples', added_by: 'other', assigned_to: 'me', quantity: null, unit: null, checked_at: null, checked_by: null, created_at: '2026-08-10T04:00:00Z' },
        ],
      },
    ];
  });

  it('builds the Shop view from what I can check, across lists', async () => {
    const store = build();
    await settle();

    // Not i2 — that is someone else's errand, and showing it to me is the
    // quiet failure this spec exists to catch.
    expect(store.myItems().map((item) => item.id)).not.toContain('i2');
    expect(store.myItems().length).toBe(3);
  });

  it('includes an unassigned item I added, and excludes an unassigned one I did not (design 4g)', async () => {
    // The widened filter is exactly canCheck's rule: the aisle view offers
    // every press the server would accept and none it would refuse.
    listRows = [
      {
        id: 'l1',
        name: 'General',
        created_by: 'me',
        shopping_items: [
          { id: 'a1', name: 'ice', added_by: 'me', assigned_to: null, quantity: null, unit: null, checked_at: null, checked_by: null, created_at: '2026-08-10T01:00:00Z' },
          { id: 'a2', name: 'limes', added_by: 'other', assigned_to: null, quantity: null, unit: null, checked_at: null, checked_by: null, created_at: '2026-08-10T02:00:00Z' },
        ],
      },
    ];
    const store = build();
    await settle();

    expect(store.myItems().map((item) => item.id)).toEqual(['a1']);
    expect(store.myUncheckedCount()).toBe(1);
  });

  it('counts the distinct lists the Shop view spans', async () => {
    const store = build();
    await settle();

    expect(store.myListCount()).toBe(2);
  });

  it('orders the Shop view unchecked first, then by name', async () => {
    const store = build();
    await settle();

    expect(store.myItems().map((item) => item.name)).toEqual(['apples', 'paper towels', 'chicken']);
  });

  it('carries the list name onto each Shop row', async () => {
    const store = build();
    await settle();

    expect(store.myItems().find((item) => item.id === 'i4')?.listName).toBe('Saturday dinner');
  });

  it('counts only my unchecked items for the badge', async () => {
    const store = build();
    await settle();

    expect(store.myUncheckedCount()).toBe(2);
  });

  it('mirrors the server rule in canCheck', async () => {
    const store = build();
    await settle();
    const [mineAssigned, theirs] = [store.lists()[0].items[0], store.lists()[0].items[1]];

    expect(store.canCheck(mineAssigned)).toBeTrue();
    expect(store.canCheck(theirs)).toBeFalse();
    expect(store.canCheck({ ...theirs, assignedTo: null, addedBy: 'me' })).toBeTrue();
    expect(store.canCheck({ ...theirs, assignedTo: null, addedBy: 'other' })).toBeFalse();
  });

  it('checks through the RPC, never a direct update', async () => {
    // The column grant makes a direct update fail in production; this pins the
    // client to the path the server actually allows.
    const store = build();
    await settle();

    await store.setChecked('i1', true);

    expect(rpcCalls).toEqual([{ fn: 'set_shopping_item_checked', args: { p_item_id: 'i1', p_checked: true } }]);
    expect(store.lists()[0].items[0].checkedAt).not.toBeNull();
    expect(store.lists()[0].items[0].checkedBy).toBe('me');
  });

  it('maps the quantity pair through, keeping the unit unnarrowed', async () => {
    const store = build();
    await settle();

    const [towels, charcoal] = store.lists()[0].items;
    expect(towels.quantity).toBe(2);
    expect(towels.unit).toBe('pack');
    expect(charcoal.quantity).toBeNull();
    expect(charcoal.unit).toBeNull();
  });

  it('sends both columns on a clear, because the constraint demands it', async () => {
    // shopping_items_unit_needs_quantity refuses a dangling unit, so clearing
    // the number without the unit is a write the database would reject.
    const store = build();
    await settle();

    await store.setQuantity('i1', null, null);

    expect(store.lists()[0].items[0].quantity).toBeNull();
    expect(store.lists()[0].items[0].unit).toBeNull();
  });

  it('drops a unit that arrives without a quantity', async () => {
    // Same constraint from the other side: the store refuses to send the
    // impossible pair rather than letting the database refuse it.
    const store = build();
    await settle();

    await store.setQuantity('i1', null, 'lb');

    expect(store.lists()[0].items[0].unit).toBeNull();
  });

  it('reports a failed load rather than rendering it as emptiness', async () => {
    failLoad = true;
    const store = build();
    await settle();

    // F-033: "no lists yet" to someone whose fetch failed is a lie.
    expect(store.loadFailed()).toBeTrue();
    expect(store.lists()).toEqual([]);
  });
});
