import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExperienceContext } from '../shell/experience-context';
import { ShoppingItem, ShoppingList, ShoppingStore } from './shopping.store';
import { GrocerySuggestion, markExisting, suggestGroceries } from './grocery-suggestions';
import { DEPARTMENT_LABEL, DEPARTMENT_ORDER, ShopGroup, shopGroupOf } from './grocery-departments';
import { SHOPPING_UNIT_GROUPS, formatQuantity, parseQuantity } from './shopping-quantity';
import { toShoppingUnit } from '../../core/db-enums';
import { ModalDirective } from '../../shared/modal.directive';

/**
 * Shared shopping lists, and Shop mode (design 5a/5b/4g).
 *
 * Two modes behind one toggle: **Lists** is where the group plans (create
 * lists via the FAB, add items through the smart add sheet, assign by tapping
 * the row's avatar), **Shop** is the store-aisle checklist of everything the
 * viewer can check off — quantity leading each line, a progress ring on top,
 * and an order frozen on arrival so checking something does not move it
 * (`shopDisplayOrder`).
 */
@Component({
  selector: 'app-shopping-tab',
  templateUrl: './shopping-tab.component.html',
  imports: [FormsModule, ModalDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShoppingTabComponent {
  protected readonly shopping = inject(ShoppingStore);
  protected readonly context = inject(ExperienceContext);

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.shopping.refresh();

    // Append anything the frozen order has not seen, in `myItems`' order.
    // The sequence is read UNTRACKED so writing it cannot re-run this.
    effect(() => {
      const ids = this.shopping.myItems().map((item) => item.id);
      const known = untracked(this.shopDisplayOrder);
      const unseen = ids.filter((id) => !known.includes(id));
      if (unseen.length > 0) {
        this.shopDisplayOrder.set([...known, ...unseen]);
      }
    });
  }

  protected readonly view = signal<'lists' | 'shop'>('lists');

  /**
   * Which lists are open. Empty on every landing, deliberately: the collapsed
   * headers are the summary view, and the component is constructed per
   * navigation so arriving at the tab always starts from the overview.
   */
  protected readonly expandedListIds = signal<ReadonlySet<string>>(new Set());

  protected isExpanded(listId: string): boolean {
    return this.expandedListIds().has(listId);
  }

  protected toggleList(listId: string): void {
    this.expandedListIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(listId)) {
        next.delete(listId);
      } else {
        next.add(listId);
      }
      return next;
    });
  }

  /**
   * The header's one-line summary. "No items yet" rather than "0 of 0 done" —
   * an empty list has no progress to report, and pretending otherwise is the
   * F-100 shape (a result claimed before there is one).
   */
  protected progressLabel(list: ShoppingList): string {
    const total = list.items.length;
    if (total === 0) {
      return 'No items yet';
    }
    const checked = list.items.filter((item) => item.checkedAt !== null).length;
    return checked === total ? 'All done' : `${checked} of ${total} done`;
  }

  protected allDone(list: ShoppingList): boolean {
    return list.items.length > 0 && list.items.every((item) => item.checkedAt !== null);
  }

  /** The list header bar's fill, 0–100. Zero for an empty list — no bar to fill. */
  protected progressPercent(list: ShoppingList): number {
    const total = list.items.length;
    if (total === 0) {
      return 0;
    }
    return Math.round((list.items.filter((item) => item.checkedAt !== null).length / total) * 100);
  }

  /** How an item's name reads with its quantity folded in — "Coffee beans · 2 lb". */
  protected quantityLabel(item: ShoppingItem): string | null {
    return formatQuantity(item.quantity, item.unit);
  }

  // ---- new list (FAB → name sheet) -----------------------------------------

  protected newListName = '';
  /** The new list's privacy, chosen before it exists. Reset with the sheet. */
  protected readonly newListPrivate = signal(false);
  protected readonly newListSheetOpen = signal(false);
  protected readonly addingList = signal(false);
  protected readonly confirmingDeleteListId = signal<string | null>(null);

  protected openNewListSheet(): void {
    this.newListName = '';
    // Reset too: a sheet that remembered "private" from last time would make
    // the next list secret without saying so.
    this.newListPrivate.set(false);
    this.newListSheetOpen.set(true);
  }

  protected closeNewListSheet(): void {
    this.newListSheetOpen.set(false);
  }

  /** Only the creator may flip a list; RLS agrees, this just hides a dead control (F-106). */
  protected canSetPrivacy(list: ShoppingList): boolean {
    return list.createdBy === this.shopping.myUserId();
  }

  protected async toggleListPrivacy(list: ShoppingList): Promise<void> {
    await this.shopping.setListPrivate(list.id, !list.isPrivate);
  }

  protected async addList(): Promise<void> {
    if (this.addingList()) {
      return;
    }
    this.addingList.set(true);
    try {
      const newId = await this.shopping.addList(this.newListName, this.newListPrivate());
      if (newId) {
        this.newListName = '';
        this.newListSheetOpen.set(false);
        // Open the list that was just made: it exists to have items added, and
        // a new list appearing collapsed and empty reads as "did that work?".
        this.expandedListIds.update((ids) => new Set(ids).add(newId));
      }
    } finally {
      this.addingList.set(false);
    }
  }

  // ---- the smart add sheet (design 5b) -------------------------------------

  protected readonly addSheetListId = signal<string | null>(null);
  /**
   * Signals rather than plain fields because the commit button's label is a
   * computed over all four — "Add 12 eggs · you're buying" has to re-render
   * on every keystroke and chip tap.
   */
  protected readonly sheetDraft = signal('');
  /**
   * Kept as TEXT: an in-progress "2." is a legal thing to have typed, and
   * coercing every keystroke to a number would fight the user's fingers.
   * `parseQuantity` decides at commit.
   */
  protected readonly sheetQty = signal('');
  protected readonly sheetUnit = signal('');
  /** null = "Anyone" — the unassigned default. */
  protected readonly sheetAssignee = signal<string | null>(null);
  /**
   * The "Added ✓" acknowledgement after each commit. Cleared by the next
   * keystroke rather than a timer: a zone timer would hold `whenStable()`
   * open in every spec that touches the sheet, and "visible until you start
   * the next item" is the honest lifetime for the message anyway.
   */
  protected readonly addedFlash = signal(false);

  protected readonly unitGroups = SHOPPING_UNIT_GROUPS;

  /** The sheet's list, resolved live so its name and items follow the store. */
  protected readonly sheetList = computed<ShoppingList | null>(() => {
    const id = this.addSheetListId();
    return id ? (this.shopping.lists().find((list) => list.id === id) ?? null) : null;
  });

  protected openAddSheet(listId: string): void {
    this.sheetDraft.set('');
    this.sheetQty.set('');
    this.sheetUnit.set('');
    // Assignee resets per open (a fresh list is a fresh context) but survives
    // across commits within one open — batches skew to one buyer.
    this.sheetAssignee.set(null);
    this.addedFlash.set(false);
    this.addSheetListId.set(listId);
  }

  protected closeAddSheet(): void {
    this.addSheetListId.set(null);
  }

  /**
   * The unit select appears only once a quantity is typed, so the common
   * no-quantity add is exactly as cheap as it was.
   */
  protected sheetUnitVisible(): boolean {
    return this.sheetQty().trim().length > 0;
  }

  /** Step the quantity by whole numbers; stepping to zero clears it (quantity is optional). */
  protected stepQty(delta: number): void {
    const current = parseQuantity(this.sheetQty()) ?? 0;
    const next = Math.max(0, Math.floor(current) + delta);
    this.sheetQty.set(next === 0 ? '' : String(next));
  }

  protected readonly sheetSuggestions = computed<GrocerySuggestion[]>(() => {
    const list = this.sheetList();
    if (!list) {
      return [];
    }
    return markExisting(
      suggestGroceries(this.sheetDraft()),
      list.items.map((item) => item.name),
    );
  });

  /**
   * The commit button's live summary — the action, said back before it is
   * taken: "Add 12 eggs · you're buying". Falls back to a plain disabled
   * "Add an item" while the field is empty.
   */
  protected readonly commitLabel = computed(() => {
    const name = this.sheetDraft().trim();
    if (!name) {
      return 'Add an item';
    }
    const quantity = parseQuantity(this.sheetQty());
    // A bare count reads as a plain number here — "Add 12 eggs", not the row
    // suffix's "12×", which is a badge convention rather than a sentence one.
    const qtyLabel =
      quantity === null ? null : this.sheetUnit() ? formatQuantity(quantity, this.sheetUnit()) : String(quantity);

    const assignee = this.sheetAssignee();
    const me = this.shopping.myUserId();
    const phrase =
      assignee === null
        ? 'anyone can grab it'
        : assignee === me
          ? "you're buying"
          : `${this.context.resolveAuthor(assignee).displayName} is buying`;

    return `Add ${qtyLabel ? qtyLabel + ' ' : ''}${name} · ${phrase}`;
  });

  /** The add form's quantity pair, parsed — [quantity, unit]. */
  private pendingSheetQuantity(): [number | null, string | null] {
    const quantity = parseQuantity(this.sheetQty());
    return [quantity, quantity === null ? null : this.sheetUnit() || null];
  }

  protected async commitAdd(): Promise<void> {
    const listId = this.addSheetListId();
    if (!listId) {
      return;
    }
    if (await this.shopping.addItem(listId, this.sheetDraft(), ...this.pendingSheetQuantity(), this.sheetAssignee())) {
      this.afterSheetAdd();
    }
  }

  /**
   * Tapping a suggestion FILLS the field; only the commit button writes
   * (owner decision 2026-08-25, reversing what this comment used to argue).
   *
   * The old behaviour added on tap, and the reasoning recorded here was that
   * fill-then-Add doubles the taps in a 15-item session. That is true, and it
   * was not the whole cost: adding on tap also COMMITTED whatever quantity,
   * unit and assignee happened to be set at that instant, so anything the
   * user meant to adjust first was decided for them — the sheet's own
   * quantity and assignee controls were unreachable on its fastest path.
   * Filling makes the chips a completion aid and leaves exactly one control
   * that writes, which is what the original mock specified.
   *
   * It changes the NAME and nothing else, so a quantity, unit or assignee
   * already set survives the tap and is still there to edit.
   */
  protected useSheetSuggestion(suggestion: GrocerySuggestion): void {
    // The template disables on-list chips; the guard here is the enforcement.
    if (suggestion.onList) {
      return;
    }
    // Through the field's own handler, so the "Added ✓" flash retires exactly
    // as it does for typing — a chip is another way of filling the same field.
    this.onSheetDraftChange(suggestion.term);
  }

  /** Clears for the next entry, keeping the assignee, and flashes "Added ✓". */
  private afterSheetAdd(): void {
    this.sheetDraft.set('');
    this.sheetQty.set('');
    this.sheetUnit.set('');
    this.addedFlash.set(true);
  }

  /** The item field's change handler: typing the next item retires the flash. */
  protected onSheetDraftChange(value: string): void {
    this.sheetDraft.set(value);
    if (value.length > 0) {
      this.addedFlash.set(false);
    }
  }

  // ---- assignment (avatar → member picker sheet) ---------------------------

  protected readonly assignPickerItemId = signal<string | null>(null);

  protected readonly assignPickerItem = computed<ShoppingItem | null>(() => {
    const id = this.assignPickerItemId();
    if (!id) {
      return null;
    }
    for (const list of this.shopping.lists()) {
      const item = list.items.find((candidate) => candidate.id === id);
      if (item) {
        return item;
      }
    }
    return null;
  });

  protected openAssignPicker(item: ShoppingItem): void {
    this.assignPickerItemId.set(item.id);
  }

  protected closeAssignPicker(): void {
    this.assignPickerItemId.set(null);
  }

  protected async pickAssignee(userId: string | null): Promise<void> {
    const item = this.assignPickerItem();
    this.assignPickerItemId.set(null);
    if (item && item.assignedTo !== userId) {
      await this.shopping.assignItem(item.id, userId);
    }
  }

  protected assigneeName(item: ShoppingItem): string | null {
    const assignee = this.context.resolveAuthorOrNull(item.assignedTo);
    return assignee ? (this.context.isMe(assignee) ? 'You' : assignee.displayName) : null;
  }

  // ---- quantity editor (unchanged mechanics; entered by tapping the name) --

  /** Which row has its quantity editor open — the confirmingDeleteListId idiom. */
  protected readonly editingQuantityItemId = signal<string | null>(null);
  protected editQty = '';
  protected editUnit = '';

  protected openQuantityEditor(item: ShoppingItem): void {
    this.editingQuantityItemId.set(item.id);
    this.editQty = item.quantity === null ? '' : String(item.quantity);
    // Narrowed HERE and only here: a unit this bundle does not know cannot be
    // a select option, so the editor falls back to none — while the name
    // suffix renders it verbatim. See toShoppingUnit.
    this.editUnit = toShoppingUnit(item.unit) ?? '';
  }

  protected closeQuantityEditor(): void {
    this.editingQuantityItemId.set(null);
  }

  protected async saveQuantity(itemId: string): Promise<void> {
    const quantity = parseQuantity(this.editQty);
    // An unparseable or out-of-range entry clears rather than errors: the
    // field is optional, empty is a legal value, and there is nothing for the
    // user to fix in a state they can simply leave.
    if (await this.shopping.setQuantity(itemId, quantity, quantity === null ? null : this.editUnit || null)) {
      this.closeQuantityEditor();
    }
  }

  protected async clearQuantity(itemId: string): Promise<void> {
    if (await this.shopping.setQuantity(itemId, null, null)) {
      this.closeQuantityEditor();
    }
  }

  // ---- shop mode (design 4g) -----------------------------------------------

  /** 2πr for the ring's r=28 — the dasharray both arcs share. */
  protected readonly RING_CIRCUMFERENCE = 2 * Math.PI * 28;

  /**
   * Shop's display order, frozen for the life of this component.
   *
   * `myItems` sorts checked items to the bottom, which is right when you
   * ARRIVE — the work left is at the top — and wrong while you are standing
   * in the aisle: every check made the list jump under the thumb that just
   * tapped it, and the next thing you meant to tap had moved. So the order
   * is taken on arrival and then held; checking something dims it in place.
   *
   * Held as an id sequence that only ever APPENDS. Anything it has not seen
   * — an item added mid-shop, someone else's assignment arriving over
   * realtime — sorts after everything known, in `myItems`' own order, and is
   * then recorded. So a new item never displaces one you are looking at.
   *
   * The component is constructed per navigation (F-113), so leaving the tab
   * and coming back re-sorts. That is the "only on load" half, and it is why
   * this lives in the component rather than the store, which outlives it.
   */
  private readonly shopDisplayOrder = signal<readonly string[]>([]);

  /** `myItems`, re-ordered by the frozen sequence. The Shop list renders this. */
  protected readonly shopItems = computed(() => {
    const items = this.shopping.myItems();
    const rank = new Map(this.shopDisplayOrder().map((id, index) => [id, index] as const));
    // Array#sort is stable, so items the sequence has not seen yet compare
    // equal and keep `myItems`' order among themselves.
    return [...items].sort(
      (a, b) =>
        (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  });

  /**
   * The Shop list, grouped by aisle.
   *
   * Two orders, and they do not fight: the DEPARTMENT order is a walk
   * through a store, and inside each one the rows keep `shopItems`' frozen
   * sequence, so checking something still dims it in place. Empty aisles are
   * dropped rather than rendered as bare headers.
   *
   * Grouping is always on — an aisle list that sometimes groups is one more
   * thing to explain in a shop — and Other is last, so the curated aisles
   * lead even when the catch-all is the biggest group.
   */
  protected readonly shopGroups = computed(() => {
    const grouped = new Map<ShopGroup, ReturnType<typeof this.shopItems>>();
    for (const item of this.shopItems()) {
      const group = shopGroupOf(item.name);
      const bucket = grouped.get(group);
      if (bucket) {
        bucket.push(item);
      } else {
        grouped.set(group, [item]);
      }
    }
    // Walk the canonical order rather than the Map, so a department can
    // never render out of place because of what got added first.
    return DEPARTMENT_ORDER.filter((group) => grouped.has(group)).map((group) => {
      const items = grouped.get(group)!;
      return {
        group,
        label: DEPARTMENT_LABEL[group],
        items,
        // Carried on the group so a COLLAPSED aisle still says where it stands —
        // the count is the reason you would open it again.
        done: items.filter((item) => item.checkedAt !== null).length,
      };
    });
  });

  /**
   * Which aisles are folded away.
   *
   * Stored as the COLLAPSED set, not the expanded one, because Shop defaults to
   * open — the mirror image of the Lists view, where collapsed headers ARE the
   * landing summary. In an aisle you want the items; folding is for the
   * departments you have finished or are not walking today.
   *
   * Component-scoped like `expandedListIds` and the frozen order, so arriving
   * at the tab always starts from everything open.
   */
  protected readonly collapsedGroups = signal<ReadonlySet<ShopGroup>>(new Set());

  protected isGroupCollapsed(group: ShopGroup): boolean {
    return this.collapsedGroups().has(group);
  }

  protected toggleGroup(group: ShopGroup): void {
    this.collapsedGroups.update((groups) => {
      const next = new Set(groups);
      if (next.has(group)) {
        next.delete(group);
      } else {
        next.add(group);
      }
      return next;
    });
  }

  protected shopChecked(): number {
    return this.shopping.myItems().filter((item) => item.checkedAt !== null).length;
  }

  protected shopTotal(): number {
    return this.shopping.myItems().length;
  }

  /** The ring arc's dashoffset — full circumference at 0%, 0 at 100%. */
  protected ringOffset(): number {
    const total = this.shopTotal();
    const fraction = total === 0 ? 0 : this.shopChecked() / total;
    return this.RING_CIRCUMFERENCE * (1 - fraction);
  }

  protected toggle(item: ShoppingItem): void {
    void this.shopping.setChecked(item.id, item.checkedAt === null);
  }
}
