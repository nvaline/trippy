import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ShoppingTabComponent } from './shopping-tab.component';
import { ShoppingStore } from '../shopping.store';
import { ExperienceContext } from '../experience-context';
import { shoppingStoreStub } from '../../../testing/store-stubs';

/**
 * The shopping forms, submitted wrong — the form contract's three questions
 * (`scripts/form-contract.test.mjs`): does the input survive, does the message
 * name the problem, is the message reachable?
 *
 * Two forms live in this template: add a list, and add an item to one. Both
 * refuse a blank without a round trip (the button is disabled), and on a
 * server failure both keep the typed text — the store clears drafts only on
 * success, which is F-239's whole lesson: a reset that runs on the rejection
 * path tells the user the app ate their entry.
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
            lists: signal([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]),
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

    // The add-item form lives inside the expanded body now; lists land
    // collapsed, so the item-form specs open General first.
    (fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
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

  it('refuses a blank list without a round trip', () => {
    // Disabled button, not a submit-then-error: blankness is knowable as you
    // type, and the store would just bounce it anyway.
    const button = input('New list name').closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.disabled).toBeTrue();

    type(input('New list name'), '   ');
    expect(button.disabled).toBeTrue();
  });

  it('keeps the list name on screen when the store refuses it', async () => {
    type(input('New list name'), 'Saturday dinner');
    input('New list name').closest('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    actionError.set("Couldn't create that list. Try again.");
    fixture.detectChanges();

    expect(addList).toHaveBeenCalledWith('Saturday dinner');
    expect(input('New list name').value).withContext('a refused entry must survive').toBe('Saturday dinner');
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain("Couldn't create");
  });

  it('refuses a blank item the same way', () => {
    const button = input('Add an item to General').closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(button.disabled).toBeTrue();
  });

  it('keeps a refused item in its own list’s input', async () => {
    type(input('Add an item to General'), 'charcoal');
    input('Add an item to General').closest('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    // The quantity pair always travels, null when the form has none — the
    // store's defaults exist for other callers, not to make this call shorter.
    expect(addItem).toHaveBeenCalledWith('l1', 'charcoal', null, null);
    expect(input('Add an item to General').value).toBe('charcoal');
  });
});
