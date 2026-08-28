import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { RefreshGate } from '../shared/refresh-gate';
import { describeRpcWriteError, describeWriteError, isStaleStateError } from '../../core/supabase-error';

export interface ShoppingItem {
  id: string;
  listId: string;
  name: string;
  addedBy: string;
  assignedTo: string | null;
  /** numeric(8,2) in the database, so 2 arrives as 2 and 2.5 as 2.5. */
  quantity: number | null;
  /**
   * The database's string, NOT narrowed — a unit this bundle does not know
   * must still render verbatim, since dropping it turns "2 lb chicken" into
   * "2x chicken", which is a different instruction rather than a degraded
   * one. `toShoppingUnit` narrows only where the editor needs an option it
   * can offer.
   */
  unit: string | null;
  checkedAt: Date | null;
  checkedBy: string | null;
}

export interface ShoppingList {
  id: string;
  name: string;
  createdBy: string;
  /**
   * Only `createdBy` can see this list or its items — enforced by RLS through
   * `can_access_list()`, NOT by this flag. The flag is what the UI draws; a
   * client that ignored it would still read nothing.
   */
  isPrivate: boolean;
  items: ShoppingItem[];
}

/** A row of the Shop view: my item, plus which list it came from. */
export interface MyShoppingItem extends ShoppingItem {
  listName: string;
}

interface ShoppingListRow {
  id: string;
  name: string;
  created_by: string;
  is_private: boolean;
  shopping_items: {
    id: string;
    name: string;
    added_by: string;
    assigned_to: string | null;
    quantity: number | null;
    unit: string | null;
    checked_at: string | null;
    checked_by: string | null;
    created_at: string;
  }[];
}

/**
 * Shared shopping lists: per-experience lists, items assignable to members,
 * and the Shop view — everything assigned to me, flat, for use in the store.
 *
 * The ideas.store shape: ExperienceContext for identity, RefreshGate for
 * re-reads on tab entry (F-113), a failed load reported rather than rendered
 * as emptiness (F-033).
 *
 * Checking off goes through the `set_shopping_item_checked` RPC, never a
 * direct update: the checked columns carry no UPDATE grant, so only the
 * assignee (or the adder of an unassigned item) can move them, enforced
 * server-side. `canCheck` mirrors that rule so the UI never offers a press
 * the server would refuse.
 */
@Injectable()
export class ShoppingStore {
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly context = inject(ExperienceContext);

  private readonly refreshGate = new RefreshGate(() => void this.load());

  constructor() {
    if (this.context.experience) {
      void this.load();
      this.refreshGate.markLoaded();
    }
  }

  /** Re-read on tab entry / regained visibility — see RefreshGate (F-113). */
  refresh(): void {
    this.refreshGate.run();
  }

  /** The signed-in user, for ownership checks in the template. */
  readonly myUserId = computed(() => this.authService.userId());

  readonly lists = signal<ShoppingList[]>([]);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly actionError = signal<string | null>(null);

  /**
   * Bumped by every write to `actionError` that is NOT the loader clearing up
   * after itself (F-326, applied here as F-327 — TimelinePhotoStore is the
   * reference implementation and carries the full reasoning).
   *
   * The loader reads it before its first await and clears only if it has not
   * moved: a load may retire an error that PREDATES it, never one raised
   * while it was in flight. A counter rather than a boolean because loads
   * overlap.
   */
  private errorGeneration = 0;

  /** Every non-loader-clear write. See `errorGeneration`. */
  private setActionError(message: string | null): void {
    this.errorGeneration++;
    this.actionError.set(message);
  }

  /** Item ids with an in-flight check/uncheck, so the box disables per-row. */
  readonly togglingIds = signal<ReadonlySet<string>>(new Set());

  /**
   * The Shop view: everything the current user can check off, unchecked
   * first, then by name — the order a person works a list in a store.
   *
   * Widened from assigned-to-me-only to exactly `canCheck`'s set (design 4g,
   * owner decision): items assigned to me PLUS unassigned items I added. The
   * mock asked for "plus Anyone items"; the permission model narrows that to
   * the Anyone items whose check the server would actually accept, so the
   * aisle view never offers a press that errors.
   */
  readonly myItems = computed<MyShoppingItem[]>(() => {
    const me = this.authService.userId();
    if (!me) {
      return [];
    }
    return this.lists()
      .flatMap((list) => list.items.filter((item) => this.canCheck(item)).map((item) => ({ ...item, listName: list.name })))
      .sort((a, b) => {
        if ((a.checkedAt === null) !== (b.checkedAt === null)) {
          return a.checkedAt === null ? -1 : 1;
        }
        return a.name.localeCompare(b.name);
      });
  });

  readonly myUncheckedCount = computed(() => this.myItems().filter((item) => item.checkedAt === null).length);

  /** How many lists the Shop view spans — the progress ring's "across M lists" line. */
  readonly myListCount = computed(() => new Set(this.myItems().map((item) => item.listId)).size);

  /**
   * Whether the RPC would let the current user check this item — the
   * assignee, or the adder while it is unassigned. Mirrored client-side so
   * the checkbox is disabled rather than erroring.
   */
  canCheck(item: ShoppingItem): boolean {
    const me = this.authService.userId();
    return item.assignedTo === me || (item.assignedTo === null && item.addedBy === me);
  }

  /**
   * Re-read when a failed write says our copy of the lists is wrong — an item
   * somebody else already deleted, a list gone with its experience (F-287).
   *
   * Factored out because all seven writes here share one loader and one error
   * signal, so the alternative was the same three lines seven times. Callers
   * await this BEFORE setting their message: load() clears `actionError`.
   */
  private async reconcile(error: unknown): Promise<void> {
    if (isStaleStateError(error)) {
      await this.load();
    }
  }

  private async load(): Promise<void> {
    const experience = this.context.experience;
    if (!experience) {
      return;
    }
    // Read BEFORE any await, so it names the state this load set out from.
    const generationAtStart = this.errorGeneration;

    this.loading.set(true);
    const { data, error } = await this.supabase.client
      .from('shopping_lists')
      .select(
        'id, name, created_by, is_private, shopping_items ( id, name, added_by, assigned_to, quantity, unit, checked_at, checked_by, created_at )',
      )
      .eq('experience_id', experience.id)
      .order('created_at', { ascending: true });
    this.loading.set(false);

    if (error || !data) {
      // A failed load is not an empty one (F-033): the template renders a
      // retryable failure state off this, never "no lists yet".
      this.loadFailed.set(true);
      return;
    }

    this.loadFailed.set(false);
    // Cleared on a successful read (F-287) — a write's message from minutes ago
    // must not outlive the condition it described.
    //
    // But ONLY if nothing set one while this load was in flight (F-326,
    // applied here as F-327). "Write handlers set theirs after awaiting this"
    // holds when the write controls the ordering — and does not when a load
    // that started EARLIER lands LATER. The constructor fires this load
    // un-awaited, so on a slow first read a refusal raised by a write in that
    // window was wiped: no message, nothing done, no way to tell why.
    if (this.errorGeneration === generationAtStart) {
      this.actionError.set(null);
    }
    this.lists.set(
      (data as ShoppingListRow[]).map((row) => ({
        id: row.id,
        name: row.name,
        createdBy: row.created_by,
        isPrivate: row.is_private,
        items: row.shopping_items
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
          .map((item) => ({
            id: item.id,
            listId: row.id,
            name: item.name,
            addedBy: item.added_by,
            assignedTo: item.assigned_to,
            // Number() rather than a cast: PostgREST serialises numeric to a
            // JSON number, but the generated type is the contract, not the
            // wire, and a numeric arriving as a string would otherwise reach
            // formatQuantity and render "2.00".
            quantity: item.quantity === null ? null : Number(item.quantity),
            unit: item.unit,
            checkedAt: item.checked_at ? new Date(item.checked_at) : null,
            checkedBy: item.checked_by,
          })),
      })),
    );
  }

  /**
   * Returns the new list's id on success, null on refusal — the caller uses
   * the id to auto-expand the list it just created, since a freshly made list
   * appearing collapsed and empty invites the question "did that work?".
   */
  /**
   * Flip a list between private and shared.
   *
   * RLS restricts the write to the creator; this is not a client-side check
   * dressed up as one. A non-creator's UPDATE is filtered to zero rows and
   * PostgREST answers 204, so the re-read in `load()` is what would put the
   * old value back on screen rather than a phantom success.
   */
  async setListPrivate(listId: string, isPrivate: boolean): Promise<boolean> {
    this.setActionError(null);
    const { error } = await this.supabase.client
      .from('shopping_lists')
      .update({ is_private: isPrivate })
      .eq('id', listId);
    if (error) {
      await this.reconcile(error);
      this.setActionError(
        describeWriteError(error, `Couldn't make that list ${isPrivate ? 'private' : 'shared'}. Try again.`),
      );
      return false;
    }
    await this.load();
    return true;
  }

  async addList(name: string, isPrivate = false): Promise<string | null> {
    const experience = this.context.experience;
    const me = this.authService.userId();
    const trimmed = name.trim();
    if (!experience || !me || !trimmed) {
      return null;
    }

    this.setActionError(null);
    const { data, error } = await this.supabase.client
      .from('shopping_lists')
      .insert({ experience_id: experience.id, created_by: me, name: trimmed, is_private: isPrivate })
      .select('id')
      .single();
    if (error || !data) {
      // The shape every write in this store follows (F-287): re-read when the
      // failure says our copy is wrong, THEN set the message — load() clears
      // actionError, so a message set first would be wiped by the refresh that
      // makes it true.
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't create that list. Try again."));
      return null;
    }
    await this.load();
    return data.id;
  }

  async deleteList(listId: string): Promise<void> {
    this.setActionError(null);
    const { error } = await this.supabase.client.from('shopping_lists').delete().eq('id', listId);
    if (error) {
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't delete that list. Try again."));
      return;
    }
    this.lists.update((lists) => lists.filter((list) => list.id !== listId));
  }

  /**
   * The quantity pair is optional and travels TOGETHER — a unit without a
   * quantity is refused by `shopping_items_unit_needs_quantity`, so the
   * caller cannot be trusted to have supplied only one.
   *
   * `assignedTo` rides the same INSERT (design 5b's assign-as-you-add): the
   * insert policy has always validated `assigned_to` membership on insert —
   * only the UPDATE path is column-pinned — so this is one write, not
   * add-then-assign, and the assignment-notification trigger fires once.
   */
  async addItem(
    listId: string,
    name: string,
    quantity: number | null = null,
    unit: string | null = null,
    assignedTo: string | null = null,
  ): Promise<boolean> {
    const me = this.authService.userId();
    const trimmed = name.trim();
    if (!me || !trimmed) {
      return false;
    }

    this.setActionError(null);
    const { error } = await this.supabase.client
      .from('shopping_items')
      .insert({
        list_id: listId,
        added_by: me,
        name: trimmed,
        quantity,
        // A dangling unit is a constraint violation, so it is dropped here
        // rather than sent to be refused.
        unit: quantity === null ? null : unit,
        assigned_to: assignedTo,
      });
    if (error) {
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't add that item. Try again."));
      return false;
    }
    await this.load();
    return true;
  }

  async deleteItem(itemId: string): Promise<void> {
    this.setActionError(null);
    const { error } = await this.supabase.client.from('shopping_items').delete().eq('id', itemId);
    if (error) {
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't delete that item. Try again."));
      return;
    }
    this.lists.update((lists) =>
      lists.map((list) => ({ ...list, items: list.items.filter((item) => item.id !== itemId) })),
    );
  }

  /** Assign to a member, or null to unassign. The server re-verifies membership. */
  async assignItem(itemId: string, userId: string | null): Promise<void> {
    this.setActionError(null);
    const { error } = await this.supabase.client
      .from('shopping_items')
      .update({ assigned_to: userId })
      .eq('id', itemId);
    if (error) {
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't assign that item. Try again."));
      return;
    }
    this.lists.update((lists) =>
      lists.map((list) => ({
        ...list,
        items: list.items.map((item) => (item.id === itemId ? { ...item, assignedTo: userId } : item)),
      })),
    );
  }

  /**
   * Set or clear an item's quantity. A plain update, like `assignItem`,
   * because these two columns carry a column-level UPDATE grant — the
   * `checked` pair does not, which is why that one is an RPC and this is not.
   *
   * Clearing sends null for both, the only combination
   * `shopping_items_unit_needs_quantity` accepts.
   */
  async setQuantity(itemId: string, quantity: number | null, unit: string | null): Promise<boolean> {
    const resolvedUnit = quantity === null ? null : unit;

    this.setActionError(null);
    const { error } = await this.supabase.client
      .from('shopping_items')
      .update({ quantity, unit: resolvedUnit })
      .eq('id', itemId);
    if (error) {
      await this.reconcile(error);
      this.setActionError(describeWriteError(error, "Couldn't update that quantity. Try again."));
      return false;
    }
    this.lists.update((lists) =>
      lists.map((list) => ({
        ...list,
        items: list.items.map((item) =>
          item.id === itemId ? { ...item, quantity, unit: resolvedUnit } : item,
        ),
      })),
    );
    return true;
  }

  async setChecked(itemId: string, checked: boolean): Promise<void> {
    const me = this.authService.userId();
    if (!me) {
      return;
    }

    this.setActionError(null);
    this.togglingIds.update((ids) => new Set(ids).add(itemId));
    try {
      const { error } = await this.supabase.client.rpc('set_shopping_item_checked', {
        p_item_id: itemId,
        p_checked: checked,
      });
      if (error) {
        // An RPC, so describeRpcWriteError: set_shopping_item_checked's own
        // refusals are written for a person to read.
        await this.reconcile(error);
        this.setActionError(describeRpcWriteError(error, "Couldn't update that item. Try again."));
        return;
      }
      this.lists.update((lists) =>
        lists.map((list) => ({
          ...list,
          items: list.items.map((item) =>
            item.id === itemId
              ? { ...item, checkedAt: checked ? new Date() : null, checkedBy: checked ? me : null }
              : item,
          ),
        })),
      );
    } finally {
      this.togglingIds.update((ids) => {
        const next = new Set(ids);
        next.delete(itemId);
        return next;
      });
    }
  }
}
