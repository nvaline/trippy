import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExperienceContext } from '../experience-context';
import { ShoppingItem, ShoppingStore } from '../shopping.store';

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

  protected newListName = '';
  protected readonly addingList = signal(false);
  /** Per-list draft item text, keyed by list id, so two lists don't share one input. */
  protected readonly drafts = signal<Readonly<Record<string, string>>>({});
  protected readonly confirmingDeleteListId = signal<string | null>(null);

  protected draft(listId: string): string {
    return this.drafts()[listId] ?? '';
  }

  protected setDraft(listId: string, value: string): void {
    this.drafts.update((drafts) => ({ ...drafts, [listId]: value }));
  }

  protected async addList(): Promise<void> {
    if (this.addingList()) {
      return;
    }
    this.addingList.set(true);
    try {
      if (await this.shopping.addList(this.newListName)) {
        this.newListName = '';
      }
    } finally {
      this.addingList.set(false);
    }
  }

  protected async addItem(listId: string): Promise<void> {
    if (await this.shopping.addItem(listId, this.draft(listId))) {
      this.setDraft(listId, '');
    }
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
