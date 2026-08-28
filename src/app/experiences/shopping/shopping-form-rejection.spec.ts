import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ShoppingTabComponent } from './shopping-tab.component';
import { ShoppingStore } from './shopping.store';
import { ExperienceContext } from '../shell/experience-context';
import { shoppingStoreStub } from '../../../testing/store-stubs';

/**
 * The shopping forms, submitted wrong — the form contract's three questions
 * (`scripts/form-contract.test.mjs`): does the input survive, does the message
 * name the problem, is the message reachable?
 *
 * Two forms live in this template, both inside sheets since design 5a/5b: the
 * new-list sheet behind the FAB, and the add sheet behind a list's "Add an
 * item" row. Both refuse a blank without a round trip (the button is
 * disabled), and on a server failure both keep the typed text — the store
 * clears drafts only on success, which is F-239's whole lesson: a reset that
 * runs on the rejection path tells the user the app ate their entry.
 */
describe('shopping forms — what happens when the entry is refused', () => {
  let fixture: ComponentFixture<ShoppingTabComponent>;
  let addList: jasmine.Spy;
  let addItem: jasmine.Spy;
  let actionError: ReturnType<typeof signal<string | null>>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };

  beforeEach(async () => {
    // Resolves false — the store's contract for "refused": the caller keeps
    // the draft, and actionError carries the message.
    addList = jasmine.createSpy('addList').and.resolveTo(false);
    addItem = jasmine.createSpy('addItem').and.resolveTo(false);
    actionError = signal<string | null>(null);

    await TestBed.configureTestingModule({
      imports: [ShoppingTabComponent],
      providers: [
        {
          provide: ShoppingStore,
          useValue: shoppingStoreStub({
            lists: signal([{ id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [] }]),
            actionError,
            addList,
            addItem,
            refresh: () => undefined,
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me] },
            isMe: () => true,
            resolveAuthorOrNull: () => me,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ShoppingTabComponent);
    fixture.detectChanges();
  });

  function input(label: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`input[aria-label="${label}"]`);
  }

  function type(element: HTMLInputElement, value: string): void {
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  /** The FAB → the new-list sheet. */
  async function openNewListSheet(): Promise<void> {
    (fixture.nativeElement.querySelector('button[aria-label="New list"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** Expand General, then its "Add an item" row → the add sheet. */
  async function openAddSheet(): Promise<void> {
    (fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const addRow = Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      (b as HTMLButtonElement).textContent!.includes('Add an item'),
    ) as HTMLButtonElement;
    addRow.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('refuses a blank list without a round trip', async () => {
    await openNewListSheet();
    // Disabled button, not a submit-then-error: blankness is knowable as you
    // type, and the store would just bounce it anyway.
    const button = input('New list name').closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.disabled).toBeTrue();

    type(input('New list name'), '   ');
    expect(button.disabled).toBeTrue();
  });

  it('keeps the list name on screen when the store refuses it', async () => {
    await openNewListSheet();
    type(input('New list name'), 'Saturday dinner');
    input('New list name').closest('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    actionError.set("Couldn't create that list. Try again.");
    fixture.detectChanges();

    // The privacy flag always travels, like the add-item sheet's quantity pair
    // below: the store's default exists for other callers, not for this one.
    expect(addList).toHaveBeenCalledWith('Saturday dinner', false);
    expect(input('New list name').value).withContext('a refused entry must survive').toBe('Saturday dinner');
    // The sheet stays open, so the message is reachable where the entry is.
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain("Couldn't create");
  });

  it('refuses a blank item the same way', async () => {
    await openAddSheet();
    const button = input('Add an item to General').closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.disabled).toBeTrue();
  });

  it('keeps a refused item in the sheet’s input', async () => {
    await openAddSheet();
    type(input('Add an item to General'), 'charcoal');
    input('Add an item to General').closest('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    actionError.set("Couldn't add that item. Try again.");
    fixture.detectChanges();

    // The quantity pair and the assignee always travel, null when the sheet
    // has none — the store's defaults exist for other callers.
    expect(addItem).toHaveBeenCalledWith('l1', 'charcoal', null, null, null);
    expect(input('Add an item to General').value).toBe('charcoal');
    expect(fixture.nativeElement.querySelector('form [role="alert"]')?.textContent).toContain("Couldn't add");
  });
});
