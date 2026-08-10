import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ShoppingTabComponent } from './shopping-tab.component';
import { ShoppingStore, ShoppingItem, ShoppingList } from '../shopping.store';
import { ExperienceContext } from '../experience-context';
import { shoppingStoreStub } from '../../../testing/store-stubs';

/**
 * The shopping tab's two faces.
 *
 * Lists is where the group plans; Shop is what someone holds in a store. The
 * behaviours pinned here are the ones a template edit can quietly break: a
 * checkbox that offers a press the server will refuse (the disabled state
 * mirrors the RPC's rule), and the assignment picker offering anyone beyond
 * the roster.
 */
describe('ShoppingTabComponent', () => {
  let fixture: ComponentFixture<ShoppingTabComponent>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500' };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500' };

  const item = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
    id: 'i1',
    listId: 'l1',
    name: 'charcoal',
    addedBy: 'me',
    assignedTo: null,
    checkedAt: null,
    checkedBy: null,
    ...overrides,
  });

  async function setup(
    lists: ShoppingList[],
    myItems: ReturnType<ShoppingStore['myItems']> = [],
    addList: (name: string) => Promise<string | null> = () => Promise.resolve(null),
    addItem: (listId: string, name: string) => Promise<boolean> = () => Promise.resolve(true),
  ): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [ShoppingTabComponent],
      providers: [
        {
          provide: ShoppingStore,
          useValue: shoppingStoreStub({
            lists: signal(lists),
            myItems: signal(myItems),
            myUncheckedCount: signal(myItems.filter((entry) => entry.checkedAt === null).length),
            myUserId: signal('me'),
            // The real rule, not a constant: assignee, or adder while unassigned.
            canCheck: (candidate: ShoppingItem) =>
              candidate.assignedTo === 'me' || (candidate.assignedTo === null && candidate.addedBy === 'me'),
            addList,
            addItem,
            refresh: () => undefined,
          }),
        },
        {
          provide: ExperienceContext,
          useValue: {
            experienceId: 'e1',
            experience: { id: 'e1', name: 'Kyoto', members: [me, ada] },
            isMe: (member: { id: string }) => member.id === 'me',
            resolveAuthorOrNull: (id: string | null) => (id === 'me' ? me : id === 'u2' ? ada : null),
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ShoppingTabComponent);
    fixture.detectChanges();
  }

  function checkbox(label: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`input[aria-label="Check off ${label}"]`);
  }

  /** Click a list's header toggle by its name. Lists land collapsed. */
  function expand(name: string): void {
    const sections = Array.from(fixture.nativeElement.querySelectorAll('section')) as HTMLElement[];
    const section = sections.find((candidate) => candidate.querySelector('h3')?.textContent?.trim() === name)!;
    (section.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  it('disables the checkbox on an item assigned to someone else', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2' }), item({ id: 'i2', name: 'ice', assignedTo: 'me' })],
      },
    ]);

    expand('General');

    // The server would refuse the press; the box must not offer it.
    expect(checkbox('charcoal').disabled).toBeTrue();
    expect(checkbox('ice').disabled).toBeFalse();
  });

  it('offers only the roster in the assignment picker', async () => {
    await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [item({})] }]);
    expand('General');

    const options = Array.from(
      fixture.nativeElement.querySelectorAll('select option') as NodeListOf<HTMLOptionElement>,
    ).map((option) => option.textContent!.trim());

    expect(options).toEqual(['Unassigned', 'You', 'Ada Lovelace']);
  });

  it('shows the Shop view with the source list under each item', async () => {
    await setup([], [
      { ...item({ id: 'i3', name: 'chicken', assignedTo: 'me' }), listName: 'Saturday dinner' },
    ]);
    (fixture.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement).click(); // Shop
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('chicken');
    expect(text).toContain('Saturday dinner');
  });

  it('tells an unassigned shopper the truth, not "all done"', async () => {
    // F-100's lesson: an empty state must say what is actually true.
    await setup([]);
    (fixture.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement).click();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Nothing assigned to you');
  });

  it('only shows list deletion to the list creator', async () => {
    await setup([
      { id: 'l1', name: 'Mine', createdBy: 'me', items: [] },
      { id: 'l2', name: 'Theirs', createdBy: 'u2', items: [] },
    ]);

    expand('Mine');
    expand('Theirs');

    const sections = Array.from(fixture.nativeElement.querySelectorAll('section')) as HTMLElement[];
    const mine = sections.find((section) => section.textContent!.includes('Mine'))!;
    const theirs = sections.find((section) => section.textContent!.includes('Theirs'))!;

    expect(mine.textContent).toContain('Delete list');
    expect(theirs.textContent).not.toContain('Delete list');
  });

  it('lands with every list collapsed — the headers are the overview', async () => {
    await setup([
      { id: 'l1', name: 'General', createdBy: 'me', items: [item({ id: 'i1', name: 'charcoal' })] },
    ]);

    expect(checkbox('charcoal')).withContext('items must not render until expanded').toBeNull();
    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(header.getAttribute('aria-expanded')).toBe('false');
  });

  it('summarises progress and my share in the collapsed header', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        items: [
          item({ id: 'i1', name: 'charcoal', assignedTo: 'me', checkedAt: new Date() }),
          item({ id: 'i2', name: 'ice', assignedTo: 'me' }),
          item({ id: 'i3', name: 'buns', assignedTo: 'u2' }),
        ],
      },
    ]);

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement;
    expect(header.textContent).toContain('1 of 3 done');
    expect(header.textContent).toContain('2 for you');
  });

  it('says "No items yet" on an empty list, not "0 of 0 done"', async () => {
    // F-100's shape: an empty list has no progress to report, and a progress
    // claim over nothing is a result invented before it exists.
    await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]);

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement;
    expect(header.textContent).toContain('No items yet');
    expect(header.textContent).not.toContain('for you');
  });

  it('celebrates a finished list, quietly', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2', checkedAt: new Date() })],
      },
    ]);

    expect((fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement).textContent).toContain('All done');
  });

  it('opens a list the moment you create it', async () => {
    // A freshly made list appearing collapsed and empty reads as "did that
    // work?" — it exists to have items added, so it arrives open.
    await setup(
      [{ id: 'l-new', name: 'Fresh', createdBy: 'me', items: [] }],
      [],
      () => Promise.resolve('l-new'),
    );

    const input = fixture.nativeElement.querySelector('input[aria-label="New list name"]') as HTMLInputElement;
    input.value = 'Fresh';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.closest('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(header.getAttribute('aria-expanded')).toBe('true');
  });

  describe('grocery suggestions', () => {
    function itemInput(): HTMLInputElement {
      return fixture.nativeElement.querySelector('input[aria-label="Add an item to General"]');
    }

    async function typeDraft(value: string): Promise<void> {
      const input = itemInput();
      input.value = value;
      input.dispatchEvent(new Event('input'));
      // NgModel inside an NgForm commits the model in a microtask, so the
      // draft signal — and the strip derived from it — lags a synchronous
      // detectChanges. The first version of this helper asserted against an
      // empty strip for exactly that reason.
      await fixture.whenStable();
      fixture.detectChanges();
    }

    function pills(): HTMLButtonElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('button[aria-label^="Add "]'));
    }

    /** Both kinds — the addable ones and the greyed already-on-the-list ones. */
    function allPills(): HTMLButtonElement[] {
      return Array.from(
        fixture.nativeElement.querySelectorAll(
          'button[aria-label^="Add "], button[aria-label$="is already on this list"]',
        ),
      );
    }

    /**
     * Expand AND settle. NgForm registers its controls in a microtask after
     * the expanded body first renders, and a keystroke dispatched before that
     * lands on an unregistered ngModel and is lost. The first version of these
     * specs hit exactly that — and one of them passed anyway, because its
     * throwaway first keystroke was the one being swallowed.
     */
    async function open(name: string): Promise<void> {
      expand(name);
      await fixture.whenStable();
      fixture.detectChanges();
    }

    it('surfaces matching terms once two characters are typed', async () => {
      await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]);
      await open('General');

      await typeDraft('m');
      expect(pills().length).withContext('one keystroke is noise, not help').toBe(0);

      await typeDraft('mil');
      expect(pills().map((pill) => pill.textContent!.trim())).toContain('+ milk');
    });

    it('adds the tapped term through the store and clears the draft', async () => {
      const added: [string, string][] = [];
      await setup(
        [{ id: 'l1', name: 'General', createdBy: 'me', items: [] }],
        [],
        () => Promise.resolve(null),
        (listId, name) => {
          added.push([listId, name]);
          return Promise.resolve(true);
        },
      );
      await open('General');
      await typeDraft('mil');

      pills().find((pill) => pill.textContent!.trim() === '+ milk')!.click();
      // Two settle cycles, not one: the first flushes addSuggestion's promise
      // chain (which clears the draft signal), and the model-to-view write
      // ngModel queues during that change detection is itself a microtask —
      // asserting input.value after a single cycle reads the stale view.
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(added).toEqual([['l1', 'milk']]);
      expect(itemInput().value).withContext('a successful add dismisses the strip').toBe('');
    });

    it('keeps the draft when the add is refused', async () => {
      // The F-239 rule reaches suggestions too: a refusal must not eat what
      // was typed, because the typed text is how the user retries.
      await setup(
        [{ id: 'l1', name: 'General', createdBy: 'me', items: [] }],
        [],
        () => Promise.resolve(null),
        () => Promise.resolve(false),
      );
      await open('General');
      await typeDraft('mil');

      pills()[0].click();
      await fixture.whenStable();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(itemInput().value).toBe('mil');
    });

    it('greys out a term the list already holds instead of hiding it', async () => {
      // Hiding it would read as "the vocabulary does not have milk"; the point
      // is to tell the user it is already there.
      await setup([
        {
          id: 'l1',
          name: 'General',
          createdBy: 'me',
          items: [
            {
              id: 'i1',
              listId: 'l1',
              name: 'milk',
              assignedTo: null,
              addedBy: 'me',
              checkedAt: null,
              checkedBy: null,
            },
          ],
        },
      ]);
      await open('General');
      await typeDraft('mil');

      const already = allPills().find((pill) => pill.textContent!.includes('milk'))!;
      expect(already.textContent!.trim()).toBe('✓ milk');
      expect(already.disabled).withContext('an already-added term is not tappable').toBeTrue();
      expect(already.getAttribute('aria-label')).toBe('milk is already on this list');

      // …while its longer relatives stay live.
      expect(pills().map((pill) => pill.textContent!.trim())).toContain('+ oat milk');
    });

    it('does not add an already-listed term even if the click gets through', async () => {
      // The disabled attribute is presentation; the component enforces it.
      const added: string[] = [];
      await setup(
        [
          {
            id: 'l1',
            name: 'General',
            createdBy: 'me',
            items: [
              {
                id: 'i1',
                listId: 'l1',
                name: 'Milk',
                assignedTo: null,
                addedBy: 'me',
                checkedAt: null,
                checkedBy: null,
              },
            ],
          },
        ],
        [],
        () => Promise.resolve(null),
        (_listId, name) => {
          added.push(name);
          return Promise.resolve(true);
        },
      );
      await open('General');
      await typeDraft('mil');

      allPills().find((pill) => pill.disabled)!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(added).toEqual([]);
    });

    it('shows nothing for a term the vocabulary does not know', async () => {
      await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]);
      await open('General');
      await typeDraft('xylophone');

      expect(pills().length).toBe(0);
    });
  });

  it('expands and collapses from the header', async () => {
    await setup([
      { id: 'l1', name: 'General', createdBy: 'me', items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'me' })] },
    ]);

    expand('General');
    expect(checkbox('charcoal')).not.toBeNull();

    expand('General');
    expect(checkbox('charcoal')).toBeNull();
  });
});
