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

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-rose-500', role: 'member' as const };
  const ada = { id: 'u2', displayName: 'Ada Lovelace', initials: 'AB', color: 'bg-indigo-500', role: 'member' as const };

  const item = (overrides: Partial<ShoppingItem>): ShoppingItem => ({
    id: 'i1',
    listId: 'l1',
    name: 'charcoal',
    addedBy: 'me',
    assignedTo: null,
    quantity: null,
    unit: null,
    checkedAt: null,
    checkedBy: null,
    ...overrides,
  });

  async function setup(
    lists: ShoppingList[],
    myItems: ReturnType<ShoppingStore['myItems']> = [],
    addList: (name: string) => Promise<string | null> = () => Promise.resolve(null),
    addItem: (
      listId: string,
      name: string,
      quantity?: number | null,
      unit?: string | null,
    ) => Promise<boolean> = () => Promise.resolve(true),
    setQuantity: (itemId: string, quantity: number | null, unit: string | null) => Promise<boolean> = () =>
      Promise.resolve(true),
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
            setQuantity,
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
  /**
   * Expand AND settle. NgForm registers its controls in a microtask after the
   * expanded body first renders, and a keystroke dispatched before that lands
   * on an unregistered ngModel and is lost. The first version of the
   * suggestion specs hit exactly that — and one of them passed anyway,
   * because its throwaway first keystroke was the one being swallowed.
   *
   * NOT named `open`. It was, while it lived inside one describe block, and
   * the quantity specs in the block above then resolved `open` to
   * **window.open** — which exists, navigates, returns a truthy Window and
   * never throws, so six specs failed with "expected null not to be null" and
   * a 404 for /General as the only clue. A helper whose name collides with a
   * global fails silently when it goes out of scope; this one cannot.
   */
  async function openList(name: string): Promise<void> {
    expand(name);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  /** One change-detection cycle, awaited — the unit of settling in this file. */
  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
  }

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

  describe('quantities', () => {
    function item(overrides: Partial<ShoppingItem> = {}): ShoppingItem {
      return {
        id: 'i1',
        listId: 'l1',
        name: 'chicken breasts',
        addedBy: 'me',
        assignedTo: null,
        quantity: null,
        unit: null,
        checkedAt: null,
        checkedBy: null,
        ...overrides,
      };
    }

    function listWith(...items: ShoppingItem[]): ShoppingList {
      return { id: 'l1', name: 'General', createdBy: 'me', items };
    }

    function badge(label: string): HTMLButtonElement | null {
      // nativeElement is `any`, so querySelectorAll cannot take a type
      // argument here — the annotation goes on the array, as elsewhere in
      // this file.
      const badges: HTMLButtonElement[] = Array.from(
        fixture.nativeElement.querySelectorAll('button[aria-label^="Change quantity of"]'),
      );
      return badges.find((button) => button.textContent!.trim() === label) ?? null;
    }

    /** The editor's Save / Clear, which carry text rather than a label. */
    function actionButton(text: string): HTMLButtonElement {
      const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('button'));
      return buttons.find((button) => button.textContent!.trim() === text)!;
    }

    function ghost(name: string): HTMLButtonElement | null {
      return fixture.nativeElement.querySelector(`button[aria-label="Add a quantity to ${name}"]`);
    }

    it('renders the quantity as a badge, in each shape it can take', async () => {
      await setup([
        listWith(
          item({ id: 'i1', name: 'chicken breasts', quantity: 2.5, unit: 'lb' }),
          item({ id: 'i2', name: 'eggs', quantity: 12 }),
          item({ id: 'i3', name: 'ice', quantity: 3, unit: 'bag' }),
        ),
      ]);
      await openList('General');

      expect(badge('2.5 lb')).withContext('measured').not.toBeNull();
      expect(badge('12×')).withContext('bare count').not.toBeNull();
      expect(badge('3 bags')).withContext('pluralised packaging').not.toBeNull();
    });

    it('offers a ghost affordance only where there is no quantity', async () => {
      // Without it, the only items you could give a quantity are the ones
      // that already have one.
      await setup([
        listWith(item({ id: 'i1', name: 'bread' }), item({ id: 'i2', name: 'eggs', quantity: 12 })),
      ]);
      await openList('General');

      expect(ghost('bread')).not.toBeNull();
      expect(ghost('eggs')).toBeNull();
    });

    it('opens the editor for that row only', async () => {
      await setup([
        listWith(item({ id: 'i1', name: 'bread' }), item({ id: 'i2', name: 'eggs', quantity: 12 })),
      ]);
      await openList('General');

      ghost('bread')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(fixture.nativeElement.querySelector('input[aria-label="Quantity of bread"]')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('input[aria-label="Quantity of eggs"]'))
        .withContext('the other row is untouched')
        .toBeNull();
      // The row's own controls step aside rather than crowding in beside the
      // editor — five controls is what makes a 390px row wrap into nonsense.
      expect(fixture.nativeElement.querySelector('select[aria-label="Assign bread"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('select[aria-label="Assign eggs"]')).not.toBeNull();
    });

    it('saves the parsed pair', async () => {
      const saved: [string, number | null, string | null][] = [];
      await setup(
        [listWith(item({ id: 'i1', name: 'bread' }))],
        [],
        () => Promise.resolve(null),
        () => Promise.resolve(true),
        (itemId, quantity, unit) => {
          saved.push([itemId, quantity, unit]);
          return Promise.resolve(true);
        },
      );
      await openList('General');

      ghost('bread')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity of bread"]') as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      fixture.detectChanges();

      const unit = fixture.nativeElement.querySelector('select[aria-label="Unit for bread"]') as HTMLSelectElement;
      unit.value = 'lb';
      unit.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();

      actionButton('Save').click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(saved).toEqual([['i1', 2, 'lb']]);
      expect(fixture.nativeElement.querySelector('input[aria-label="Quantity of bread"]'))
        .withContext('a successful save closes the editor')
        .toBeNull();
    });

    it('clears both columns together', async () => {
      // shopping_items_unit_needs_quantity refuses a dangling unit, so Clear
      // cannot send only the number.
      const saved: [string, number | null, string | null][] = [];
      await setup(
        [listWith(item({ id: 'i1', name: 'chicken breasts', quantity: 2, unit: 'lb' }))],
        [],
        () => Promise.resolve(null),
        () => Promise.resolve(true),
        (itemId, quantity, unit) => {
          saved.push([itemId, quantity, unit]);
          return Promise.resolve(true);
        },
      );
      await openList('General');

      badge('2 lb')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      actionButton('Clear').click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(saved).toEqual([['i1', null, null]]);
    });

    it('renders an unknown unit verbatim rather than dropping it', async () => {
      // A newer migration meeting an older bundle. "2 furlong" is honest;
      // "2×" would silently change the instruction.
      await setup([listWith(item({ id: 'i1', name: 'rope', quantity: 2, unit: 'furlong' }))]);
      await openList('General');

      expect(badge('2 furlong')).not.toBeNull();
    });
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

    it('surfaces matching terms once two characters are typed', async () => {
      await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]);
      await openList('General');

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
      await openList('General');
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
      await openList('General');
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
              quantity: null,
              unit: null,
              checkedAt: null,
              checkedBy: null,
            },
          ],
        },
      ]);
      await openList('General');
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
                quantity: null,
                unit: null,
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
      await openList('General');
      await typeDraft('mil');

      allPills().find((pill) => pill.disabled)!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(added).toEqual([]);
    });

    it('carries the form quantity onto a tapped suggestion', async () => {
      // The pill is a name-completion for the SAME form: typing 2, picking
      // lb, then tapping "+ milk" has to mean what it looks like.
      const added: [string, string, number | null | undefined, string | null | undefined][] = [];
      await setup(
        [{ id: 'l1', name: 'General', createdBy: 'me', items: [] }],
        [],
        () => Promise.resolve(null),
        (listId, name, quantity, unit) => {
          added.push([listId, name, quantity, unit]);
          return Promise.resolve(true);
        },
      );
      await openList('General');

      const qty = fixture.nativeElement.querySelector(
        'input[aria-label="Quantity for the next item on General"]',
      ) as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      // TWO cycles, not one, and this is the third distinct way that pipeline
      // has bitten in this file: the first settle commits the model, and the
      // detectChanges that follows is what CREATES the unit select — so its
      // ngModel has not registered yet. A change event dispatched here lands
      // on an unregistered control and is silently dropped.
      await settle();
      await settle();

      // The unit select exists only once a quantity is typed.
      const unit = fixture.nativeElement.querySelector(
        'select[aria-label="Unit for the next item on General"]',
      ) as HTMLSelectElement;
      expect(unit).withContext('the unit picker appears with the quantity').not.toBeNull();
      unit.value = 'lb';
      unit.dispatchEvent(new Event('change'));
      await settle();

      await typeDraft('mil');
      pills().find((pill) => pill.textContent!.trim() === '+ milk')!.click();
      await settle();
      // And once more for the model-to-view write, which is its own microtask
      // after the model itself has been cleared.
      await settle();

      expect(added).toEqual([['l1', 'milk', 2, 'lb']]);
      expect(qty.value).withContext('a successful add clears the whole form').toBe('');
    });

    it('shows nothing for a term the vocabulary does not know', async () => {
      await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [] }]);
      await openList('General');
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

  describe('phone-width containment', () => {
    // A narrowed HOST is a faithful phone for THIS template because it uses no
    // media queries — overflow here is container-driven flex arithmetic. That
    // is the opposite of dashboard-header-fit.spec.ts's lesson ("a narrow
    // element is not a narrow viewport"), which applies to media queries and
    // does not transfer. 350px is a 390px phone minus the page padding.
    //
    // Both regressions below shipped and were measured in a real browser
    // (2026-08-13): the Add button 88px outside the card the moment the unit
    // select appeared (a text input will not shrink below its ~180px intrinsic
    // width without min-w), and the quantity editor's Clear 29px outside at
    // 360px with the item name crushed to zero.
    function constrain(): void {
      const host = fixture.nativeElement as HTMLElement;
      host.style.display = 'block';
      host.style.width = '350px';
    }

    function noHorizontalOverflow(root: HTMLElement): string[] {
      const rootRight = root.getBoundingClientRect().right;
      return Array.from(root.querySelectorAll<HTMLElement>('input, select, button, span'))
        .filter((el) => el.getBoundingClientRect().right > rootRight + 0.5)
        .map((el) => `${el.tagName}${el.textContent ? ` "${el.textContent.trim()}"` : ''}`);
    }

    it('the quantity editor stays inside the card, with the item name readable', async () => {
      await setup([listWithNamed(item({ id: 'i1', name: 'chicken breasts', quantity: 2, unit: 'lb' }))]);
      constrain();
      await openList('General');

      (
        fixture.nativeElement.querySelector('button[aria-label="Change quantity of chicken breasts"]') as HTMLButtonElement
      ).click();
      await settle();

      const editorRow = fixture.nativeElement.querySelector('li') as HTMLElement;
      expect(noHorizontalOverflow(editorRow)).toEqual([]);
      expect(editorRow.scrollWidth).toBeLessThanOrEqual(editorRow.clientWidth);

      // The name is the editor's heading now — it used to be squeezed to zero
      // width, so you could not see which item you were editing.
      const name = editorRow.querySelector('span') as HTMLElement;
      expect(name.textContent).toContain('chicken breasts');
      expect(name.offsetWidth).toBeGreaterThan(100);
    });

    it('the add form keeps its Add button inside the card once the unit select appears', async () => {
      await setup([listWithNamed(item({ id: 'i1', name: 'charcoal' }))]);
      constrain();
      await openList('General');

      const qty = fixture.nativeElement.querySelector('input[aria-label^="Quantity for the next item"]') as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      await settle();

      const form = fixture.nativeElement.querySelector('form:not([class*="mb-6"])') as HTMLElement;
      expect(fixture.nativeElement.querySelector('select[aria-label^="Unit for the next item"]'))
        .withContext('the unit select is what triggered the original overflow')
        .not.toBeNull();
      expect(noHorizontalOverflow(form)).toEqual([]);
      expect(form.scrollWidth).toBeLessThanOrEqual(form.clientWidth);
    });

    function listWithNamed(...items: ShoppingItem[]): ShoppingList {
      return { id: 'l1', name: 'General', createdBy: 'me', items };
    }
  });
});
