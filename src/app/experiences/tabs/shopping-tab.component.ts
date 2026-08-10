import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExperienceContext } from '../experience-context';
import { ShoppingItem, ShoppingList, ShoppingStore } from '../shopping.store';
import { GrocerySuggestion, markExisting, suggestGroceries } from '../grocery-suggestions';
import { SHOPPING_UNIT_GROUPS, formatQuantity, parseQuantity } from '../shopping-quantity';
import { toShoppingUnit } from '../../core/db-enums';

/**
 * Shared shopping lists, and the Shop view.
 *
 * Two modes behind one toggle: **Lists** is where the group plans (create
 * lists, add items, assign them), **Shop** is the flat checkable list of
 * everything assigned to me — the screen someone actually holds in a store,
 * which is why it is deliberately sparse: name, source list, checkbox.
 */
@Component({
  selector: 'app-shopping-tab',
  templateUrl: './shopping-tab.component.html',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShoppingTabComponent {
  protected readonly shopping = inject(ShoppingStore);
  protected readonly context = inject(ExperienceContext);

  constructor() {
    // Constructed per navigation; the store is not (F-113).
    this.shopping.refresh();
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

  /** How many items on this list are assigned to the viewer — the headline count. */
  protected myCountFor(list: ShoppingList): number {
    const me = this.shopping.myUserId();
    return me ? list.items.filter((item) => item.assignedTo === me).length : 0;
  }

  /**
   * The collapsed header's one-line summary. "No items yet" rather than
   * "0 of 0 done" — an empty list has no progress to report, and pretending
   * otherwise is the F-100 shape (a result claimed before there is one).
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

  protected newListName = '';
  protected readonly addingList = signal(false);
  /** Per-list draft item text, keyed by list id, so two lists don't share one input. */
  protected readonly drafts = signal<Readonly<Record<string, string>>>({});
  protected readonly confirmingDeleteListId = signal<string | null>(null);

  /**
   * The add form's quantity, per list and kept as TEXT: an in-progress "2."
   * is a legal thing to have typed, and coercing every keystroke to a number
   * would fight the user's fingers. `parseQuantity` decides at submit.
   */
  protected readonly qtyDrafts = signal<Readonly<Record<string, string>>>({});
  protected readonly unitDrafts = signal<Readonly<Record<string, string>>>({});

  /** Which row has its quantity editor open — the confirmingDeleteListId idiom. */
  protected readonly editingQuantityItemId = signal<string | null>(null);
  protected editQty = '';
  protected editUnit = '';

  protected readonly unitGroups = SHOPPING_UNIT_GROUPS;

  protected draft(listId: string): string {
    return this.drafts()[listId] ?? '';
  }

  protected setDraft(listId: string, value: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [listId]: value }));
  }

  protected qtyDraft(listId: string): string {
    return this.qtyDrafts()[listId] ?? '';
  }

  protected setQtyDraft(listId: string, value: string): void {
    this.qtyDrafts.update((drafts) => ({ ...drafts, [listId]: value }));
  }

  protected unitDraft(listId: string): string {
    return this.unitDrafts()[listId] ?? '';
  }

  protected setUnitDraft(listId: string, value: string): void {
    this.unitDrafts.update((drafts) => ({ ...drafts, [listId]: value }));
  }

  /**
   * The unit select appears only once a quantity is typed, so the common
   * no-quantity add is exactly the form it was before this feature.
   */
  protected unitPickerVisible(listId: string): boolean {
    return this.qtyDraft(listId).trim().length > 0;
  }

  /** How an item's quantity reads, or null when it has none. */
  protected quantityLabel(item: ShoppingItem): string | null {
    return formatQuantity(item.quantity, item.unit);
  }

  protected openQuantityEditor(item: ShoppingItem): void {
    this.editingQuantityItemId.set(item.id);
    this.editQty = item.quantity === null ? '' : String(item.quantity);
    // Narrowed HERE and only here: a unit this bundle does not know cannot be
    // a select option, so the editor falls back to none — while the badge
    // that is being replaced rendered it verbatim. See toShoppingUnit.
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

  protected async addList(): Promise<void> {
    if (this.addingList()) {
      return;
    }
    this.addingList.set(true);
    try {
      const newId = await this.shopping.addList(this.newListName);
      if (newId) {
        this.newListName = '';
        // Open the list that was just made: it exists to have items added, and
        // a new list appearing collapsed and empty reads as "did that work?".
        this.expandedListIds.update((ids) => new Set(ids).add(newId));
      }
    } finally {
      this.addingList.set(false);
    }
  }

  /**
   * Suggestions for a list's draft — from the bundled vocabulary, so this is
   * instant and offline (see grocery-suggestions.ts for why not an API yet).
   * Empty below the 2-character floor, which is also what hides the strip.
   */
  protected suggestionsFor(list: ShoppingList): GrocerySuggestion[] {
    return markExisting(
      suggestGroceries(this.draft(list.id)),
      list.items.map((item) => item.name),
    );
  }

  /**
   * Tapping a suggestion ADDS it, rather than filling the input: in a
   * 15-item list-building session fill-then-Add doubles the taps, the form's
   * whole intent is adding, and a mis-add is one tap to delete. Clearing the
   * draft on success is what dismisses the strip.
   */
  protected async addSuggestion(listId: string, suggestion: GrocerySuggestion): Promise<void> {
    // The template disables these, so this guard is redundant through the UI
    // and deliberate anyway: it is the one place the rule is enforced rather
    // than merely displayed.
    if (suggestion.onList) {
      return;
    }
    // The pill is a name-completion for the SAME form, so it carries that
    // form's quantity: typing 2, picking lb, then tapping "+ chicken breasts"
    // has to mean what it looks like.
    if (await this.shopping.addItem(listId, suggestion.term, ...this.pendingQuantity(listId))) {
      this.clearAddForm(listId);
    }
  }

  protected async addItem(listId: string): Promise<void> {
    if (await this.shopping.addItem(listId, this.draft(listId), ...this.pendingQuantity(listId))) {
      this.clearAddForm(listId);
    }
  }

  /** The add form's quantity pair, parsed — [quantity, unit]. */
  private pendingQuantity(listId: string): [number | null, string | null] {
    const quantity = parseQuantity(this.qtyDraft(listId));
    return [quantity, quantity === null ? null : this.unitDraft(listId) || null];
  }

  private clearAddForm(listId: string): void {
    this.setDraft(listId, '');
    this.setQtyDraft(listId, '');
    this.setUnitDraft(listId, '');
  }

  /** The select hands over '' for "unassigned"; the store wants null. */
  protected assign(itemId: string, value: string): void {
    void this.shopping.assignItem(itemId, value || null);
  }

  protected toggle(item: ShoppingItem): void {
    void this.shopping.setChecked(item.id, item.checkedAt === null);
  }

  protected assigneeName(item: ShoppingItem): string | null {
    const assignee = this.context.resolveAuthorOrNull(item.assignedTo);
    return assignee ? (this.context.isMe(assignee) ? 'You' : assignee.displayName) : null;
  }
}
