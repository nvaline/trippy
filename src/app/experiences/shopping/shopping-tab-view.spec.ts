import { ComponentFixture, TestBed } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { ShoppingTabComponent } from './shopping-tab.component';
import { ShoppingStore, ShoppingItem, ShoppingList } from './shopping.store';
import { ExperienceContext } from '../shell/experience-context';
import { shoppingStoreStub } from '../../../testing/store-stubs';

/**
 * The shopping tab's two faces (design 5a/5b/4g).
 *
 * Lists is where the group plans; Shop is what someone holds in a store. The
 * behaviours pinned here are the ones a template edit can quietly break: a
 * checkbox that offers a press the server will refuse (the disabled state
 * mirrors the RPC's rule), the avatar picker assigning the person actually
 * tapped, the add sheet's commit label saying what the commit will do, and
 * the Shop ring's numbers agreeing with the list under it.
 */
describe('ShoppingTabComponent', () => {
  let fixture: ComponentFixture<ShoppingTabComponent>;

  /**
   * The stub's `myItems`, held so a spec can land a check the way the real
   * store would — by replacing the array with a re-sorted one. That is the
   * only way to test that the VIEW refuses to follow the re-sort.
   */
  let myItemsSignal: WritableSignal<ReturnType<ShoppingStore['myItems']>>;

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
      assignedTo?: string | null,
    ) => Promise<boolean> = () => Promise.resolve(true),
    setQuantity: (itemId: string, quantity: number | null, unit: string | null) => Promise<boolean> = () =>
      Promise.resolve(true),
    assignItem: (itemId: string, userId: string | null) => Promise<void> = () => Promise.resolve(),
  ): Promise<void> {
    myItemsSignal = signal(myItems);

    await TestBed.configureTestingModule({
      imports: [ShoppingTabComponent],
      providers: [
        {
          provide: ShoppingStore,
          useValue: shoppingStoreStub({
            lists: signal(lists),
            myItems: myItemsSignal,
            myUncheckedCount: signal(myItems.filter((entry) => entry.checkedAt === null).length),
            myListCount: signal(new Set(myItems.map((entry) => entry.listId)).size),
            myUserId: signal('me'),
            // The real rule, not a constant: assignee, or adder while unassigned.
            canCheck: (candidate: ShoppingItem) =>
              candidate.assignedTo === 'me' || (candidate.assignedTo === null && candidate.addedBy === 'me'),
            addList,
            addItem,
            setQuantity,
            assignItem,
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

  function buttonByText(text: string): HTMLButtonElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent!.trim() === text,
    ) as HTMLButtonElement;
  }

  /**
   * Expand AND settle. NgForm registers its controls in a microtask after a
   * body first renders, and a keystroke dispatched before that lands on an
   * unregistered ngModel and is lost. The first version of the suggestion
   * specs hit exactly that — and one of them passed anyway, because its
   * throwaway first keystroke was the one being swallowed.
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
    // Matched on the NAME element, not the heading's text: a private list's
    // heading also carries an "Only you" badge, and loosening this to includes()
    // would match a list whose name is a prefix of another's.
    const section = sections.find(
      (candidate) => candidate.querySelector('h3 [data-list-name]')?.textContent?.trim() === name,
    )!;
    (section.querySelector('button[aria-expanded]') as HTMLButtonElement).click();
    fixture.detectChanges();
  }

  /** Expand a list and open its add sheet (design 5b). */
  async function openAddSheet(name: string): Promise<void> {
    await openList(name);
    Array.from(fixture.nativeElement.querySelectorAll('button'))
      .map((b) => b as HTMLButtonElement)
      .find((b) => b.textContent!.includes('Add an item'))!
      .click();
    fixture.detectChanges();
    await settle();
  }

  it('disables the checkbox on an item assigned to someone else', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        isPrivate: false,
        items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2' }), item({ id: 'i2', name: 'ice', assignedTo: 'me' })],
      },
    ]);

    expand('General');

    // The server would refuse the press; the box must not offer it.
    expect(checkbox('charcoal').disabled).toBeTrue();
    expect(checkbox('ice').disabled).toBeFalse();
  });

  describe('the avatar assignment picker (design 5a)', () => {
    const listWithOne = (assignedTo: string | null): ShoppingList[] => [
      { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [item({ id: 'i1', name: 'charcoal', assignedTo })] },
    ];

    it('renders the assignee initials on the row, or a dashed circle when unassigned', async () => {
      await setup([
        {
          id: 'l1',
          name: 'General',
          createdBy: 'me',
          isPrivate: false,
          items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2' }), item({ id: 'i2', name: 'ice', assignedTo: null })],
        },
      ]);
      expand('General');

      const assigned = fixture.nativeElement.querySelector(
        'button[aria-label^="Assigned to Ada Lovelace"]',
      ) as HTMLElement;
      expect(assigned.textContent).toContain('AB');

      expect(
        fixture.nativeElement.querySelector('button[aria-label="Assign someone to buy ice"]'),
      ).not.toBeNull();
    });

    it('offers only the roster plus Anyone, with the current assignee marked', async () => {
      await setup(listWithOne('u2'));
      expand('General');

      (fixture.nativeElement.querySelector('button[aria-label^="Assigned to"]') as HTMLButtonElement).click();
      fixture.detectChanges();

      const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      // Row text carries the avatar initials too, so match by inclusion.
      const rows = Array.from(dialog.querySelectorAll('button')).map((b) => (b as HTMLElement).textContent!.trim());
      expect(rows.length).toBe(3);
      expect(rows[0]).toContain('Anyone');
      expect(rows[1]).toContain('You');
      expect(rows[2]).toContain('Ada Lovelace');
      // The check glyph sits on Ada's row: exactly one marked row.
      expect(dialog.querySelectorAll('svg').length).toBe(1);
    });

    it('assigns the person actually tapped, and closes', async () => {
      const assigned: [string, string | null][] = [];
      await setup(listWithOne(null), [], undefined, undefined, undefined, (itemId, userId) => {
        assigned.push([itemId, userId]);
        return Promise.resolve();
      });
      expand('General');

      (fixture.nativeElement.querySelector('button[aria-label="Assign someone to buy charcoal"]') as HTMLButtonElement).click();
      fixture.detectChanges();

      const dialog = fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      (Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent!.includes('Ada Lovelace')) as HTMLButtonElement).click();
      await settle();

      expect(assigned).toEqual([['i1', 'u2']]);
      expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    });

    it('unassigns through Anyone, and skips the write when nothing changed', async () => {
      const assigned: [string, string | null][] = [];
      await setup(listWithOne('u2'), [], undefined, undefined, undefined, (itemId, userId) => {
        assigned.push([itemId, userId]);
        return Promise.resolve();
      });
      expand('General');

      const openPicker = () => {
        (fixture.nativeElement.querySelector('button[aria-label^="Assigned to"]') as HTMLButtonElement).click();
        fixture.detectChanges();
        return fixture.nativeElement.querySelector('[role="dialog"]') as HTMLElement;
      };

      // Re-picking the current assignee is a no-op, not a redundant write.
      let dialog = openPicker();
      (Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent!.includes('Ada Lovelace')) as HTMLButtonElement).click();
      await settle();
      expect(assigned).toEqual([]);

      dialog = openPicker();
      (Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent!.trim() === 'Anyone') as HTMLButtonElement).click();
      await settle();
      expect(assigned).toEqual([['i1', null]]);
    });
  });

  it('only shows list deletion to the list creator', async () => {
    await setup([
      { id: 'l1', name: 'Mine', createdBy: 'me', isPrivate: false, items: [] },
      { id: 'l2', name: 'Theirs', createdBy: 'u2', isPrivate: false, items: [] },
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
      { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [item({ id: 'i1', name: 'charcoal' })] },
    ]);

    expect(checkbox('charcoal')).withContext('items must not render until expanded').toBeNull();
    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(header.getAttribute('aria-expanded')).toBe('false');
  });

  it('summarises progress in the header, with the bar matching the count', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        isPrivate: false,
        items: [
          item({ id: 'i1', name: 'charcoal', assignedTo: 'me', checkedAt: new Date() }),
          item({ id: 'i2', name: 'ice', assignedTo: 'me' }),
          item({ id: 'i3', name: 'buns', assignedTo: 'u2' }),
        ],
      },
    ]);

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement;
    expect(header.textContent).toContain('1 of 3 done');
    // The slim progress bar (design 5a): its fill is the same fraction the
    // count states — a bar disagreeing with its caption is worse than none.
    const fill = header.querySelector('span[style*="width"]') as HTMLElement;
    expect(fill.style.width).toBe('33%');
  });

  it('says "No items yet" on an empty list, with no bar to fill', async () => {
    // F-100's shape: an empty list has no progress to report, and a progress
    // claim over nothing is a result invented before it exists.
    await setup([{ id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [] }]);

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement;
    expect(header.textContent).toContain('No items yet');
    expect(header.querySelector('span[style*="width"]')).withContext('no progress bar over nothing').toBeNull();
  });

  it('celebrates a finished list, quietly', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        isPrivate: false,
        items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2', checkedAt: new Date() })],
      },
    ]);

    expect((fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLElement).textContent).toContain('All done');
  });

  it('opens a list the moment you create it, through the FAB sheet', async () => {
    // A freshly made list appearing collapsed and empty reads as "did that
    // work?" — it exists to have items added, so it arrives open.
    await setup(
      [{ id: 'l-new', name: 'Fresh', createdBy: 'me', isPrivate: false, items: [] }],
      [],
      () => Promise.resolve('l-new'),
    );

    (fixture.nativeElement.querySelector('button[aria-label="New list"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await settle();

    const input = fixture.nativeElement.querySelector('input[aria-label="New list name"]') as HTMLInputElement;
    input.value = 'Fresh';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    input.closest('form')!.dispatchEvent(new Event('submit'));
    await settle();

    const header = fixture.nativeElement.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(header.getAttribute('aria-expanded')).toBe('true');
    // And the sheet closed behind it.
    expect(fixture.nativeElement.querySelector('input[aria-label="New list name"]')).toBeNull();
  });

  describe('quantities in the rows', () => {
    function rowItem(overrides: Partial<ShoppingItem> = {}): ShoppingItem {
      return item({ id: 'i1', name: 'chicken breasts', ...overrides });
    }

    function listWith(...items: ShoppingItem[]): ShoppingList {
      return { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items };
    }

    /** The name button that carries the folded-in quantity and opens the editor. */
    function nameButton(name: string): HTMLButtonElement | null {
      return fixture.nativeElement.querySelector(`button[aria-label="Edit quantity of ${name}"]`);
    }

    /** The editor's Save / Clear, which carry text rather than a label. */
    function actionButton(text: string): HTMLButtonElement {
      const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('button'));
      return buttons.find((button) => button.textContent!.trim() === text)!;
    }

    it('folds the quantity into the name, in each shape it can take', async () => {
      await setup([
        listWith(
          rowItem({ id: 'i1', name: 'chicken breasts', quantity: 2.5, unit: 'lb' }),
          rowItem({ id: 'i2', name: 'eggs', quantity: 12 }),
          rowItem({ id: 'i3', name: 'ice', quantity: 3, unit: 'bag' }),
          rowItem({ id: 'i4', name: 'bread' }),
        ),
      ]);
      await openList('General');

      expect(nameButton('chicken breasts')!.textContent!.replace(/\s+/g, ' ')).toContain('chicken breasts · 2.5 lb');
      expect(nameButton('eggs')!.textContent!.replace(/\s+/g, ' ')).toContain('eggs · 12×');
      expect(nameButton('ice')!.textContent!.replace(/\s+/g, ' ')).toContain('ice · 3 bags');
      // No quantity → no separator: the suffix renders only when there is one.
      expect(nameButton('bread')!.textContent!).not.toContain('·');
    });

    it('opens the editor for that row only, replacing its controls', async () => {
      await setup([
        listWith(rowItem({ id: 'i1', name: 'bread' }), rowItem({ id: 'i2', name: 'eggs', quantity: 12 })),
      ]);
      await openList('General');

      nameButton('bread')!.click();
      fixture.detectChanges();
      await settle();

      expect(fixture.nativeElement.querySelector('input[aria-label="Quantity of bread"]')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('input[aria-label="Quantity of eggs"]'))
        .withContext('the other row is untouched')
        .toBeNull();
      // The row's own controls step aside rather than crowding in beside the
      // editor — the avatar and delete belong to the resting row.
      expect(fixture.nativeElement.querySelector('button[aria-label="Assign someone to buy bread"]')).toBeNull();
      expect(fixture.nativeElement.querySelector('button[aria-label="Assign someone to buy eggs"]')).not.toBeNull();
    });

    it('saves the parsed pair', async () => {
      const saved: [string, number | null, string | null][] = [];
      await setup(
        [listWith(rowItem({ id: 'i1', name: 'bread' }))],
        [],
        () => Promise.resolve(null),
        () => Promise.resolve(true),
        (itemId, quantity, unit) => {
          saved.push([itemId, quantity, unit]);
          return Promise.resolve(true);
        },
      );
      await openList('General');

      nameButton('bread')!.click();
      fixture.detectChanges();
      await settle();

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity of bread"]') as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      await settle();

      const unit = fixture.nativeElement.querySelector('select[aria-label="Unit for bread"]') as HTMLSelectElement;
      unit.value = 'lb';
      unit.dispatchEvent(new Event('change'));
      await settle();

      actionButton('Save').click();
      await settle();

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
        [listWith(rowItem({ id: 'i1', name: 'chicken breasts', quantity: 2, unit: 'lb' }))],
        [],
        () => Promise.resolve(null),
        () => Promise.resolve(true),
        (itemId, quantity, unit) => {
          saved.push([itemId, quantity, unit]);
          return Promise.resolve(true);
        },
      );
      await openList('General');

      nameButton('chicken breasts')!.click();
      fixture.detectChanges();
      await settle();

      actionButton('Clear').click();
      await settle();

      expect(saved).toEqual([['i1', null, null]]);
    });

    it('renders an unknown unit verbatim rather than dropping it', async () => {
      // A newer migration meeting an older bundle. "2 furlong" is honest;
      // "2×" would silently change the instruction.
      await setup([listWith(rowItem({ id: 'i1', name: 'rope', quantity: 2, unit: 'furlong' }))]);
      await openList('General');

      expect(nameButton('rope')!.textContent!.replace(/\s+/g, ' ')).toContain('rope · 2 furlong');
    });
  });

  describe('the add sheet (design 5b)', () => {
    function itemInput(): HTMLInputElement {
      return fixture.nativeElement.querySelector('input[aria-label="Add an item to General"]');
    }

    async function typeDraft(value: string): Promise<void> {
      const input = itemInput();
      input.value = value;
      input.dispatchEvent(new Event('input'));
      // NgModel inside an NgForm commits the model in a microtask, so the
      // draft signal — and everything derived from it — lags a synchronous
      // detectChanges.
      await fixture.whenStable();
      fixture.detectChanges();
    }

    // Chips are labelled "Use <term>" since 2026-08-25 — they fill the field
    // rather than adding. These selectors tracked the old "Add " label and
    // silently matched NOTHING when it changed, failing three specs at once,
    // two of which were about the vocabulary rather than the label.
    function pills(): HTMLButtonElement[] {
      return Array.from(fixture.nativeElement.querySelectorAll('button[aria-label^="Use "]'));
    }

    /** Both kinds — the usable ones and the greyed already-on-the-list ones. */
    function allPills(): HTMLButtonElement[] {
      return Array.from(
        fixture.nativeElement.querySelectorAll(
          'button[aria-label^="Use "], button[aria-label$="is already on this list"]',
        ),
      );
    }

    function commitButton(): HTMLButtonElement {
      return itemInput().closest('form')!.querySelector('button[type="submit"]') as HTMLButtonElement;
    }

    const emptyGeneral: ShoppingList[] = [{ id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [] }];

    it('titles itself for the list it feeds', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');

      expect(fixture.nativeElement.querySelector('[role="dialog"]')!.textContent).toContain('Add to General');
    });

    it('summarises the commit live: name, quantity, and who is buying', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');

      expect(commitButton().textContent!.trim()).toBe('Add an item');
      expect(commitButton().disabled).toBeTrue();

      await typeDraft('eggs');
      expect(commitButton().textContent!.trim()).toBe('Add eggs · anyone can grab it');

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity"]') as HTMLInputElement;
      qty.value = '12';
      qty.dispatchEvent(new Event('input'));
      await settle();
      expect(commitButton().textContent!.trim()).toBe('Add 12 eggs · anyone can grab it');

      // Selecting myself flips the phrase; the label follows every input live.
      // Chip text carries the avatar initials, so match by suffix.
      Array.from(fixture.nativeElement.querySelectorAll('button'))
        .map((b) => b as HTMLButtonElement)
        .find((b) => b.getAttribute('aria-pressed') !== null && b.textContent!.trim().endsWith('You'))!
        .click();
      fixture.detectChanges();
      expect(commitButton().textContent!.trim()).toBe("Add 12 eggs · you're buying");
    });

    it('commits the sheet state as one add, keeps the sheet open, and flashes', async () => {
      const added: [string, string, number | null | undefined, string | null | undefined, string | null | undefined][] = [];
      await setup(
        emptyGeneral,
        [],
        () => Promise.resolve(null),
        (listId, name, quantity, unit, assignedTo) => {
          added.push([listId, name, quantity, unit, assignedTo]);
          return Promise.resolve(true);
        },
      );
      await openAddSheet('General');
      await typeDraft('eggs');

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity"]') as HTMLInputElement;
      qty.value = '12';
      qty.dispatchEvent(new Event('input'));
      await settle();

      itemInput().closest('form')!.dispatchEvent(new Event('submit'));
      await settle();
      await settle();

      expect(added).toEqual([['l1', 'eggs', 12, null, null]]);
      // Rapid entry: the sheet stays open, cleared, acknowledged.
      expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
      expect(itemInput().value).toBe('');
      expect(fixture.nativeElement.textContent).toContain('Added ✓');

      // The flash retires when the next item starts — its honest lifetime.
      await typeDraft('b');
      expect(fixture.nativeElement.textContent).not.toContain('Added ✓');
    });

    it('steps the quantity with the − / + buttons, clearing at zero', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');

      const qty = () => fixture.nativeElement.querySelector('input[aria-label="Quantity"]') as HTMLInputElement;
      const step = (label: string) =>
        (fixture.nativeElement.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click();

      step('Increase quantity');
      await settle();
      expect(qty().value).toBe('1');

      step('Increase quantity');
      await settle();
      expect(qty().value).toBe('2');

      step('Decrease quantity');
      step('Decrease quantity');
      await settle();
      // Quantity is optional; zero means none, not "0".
      expect(qty().value).toBe('');

      step('Decrease quantity');
      await settle();
      expect(qty().value).withContext('stepping below none stays none').toBe('');
    });

    it('shows the unit select only once a quantity exists', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');

      expect(fixture.nativeElement.querySelector('select[aria-label="Unit"]')).toBeNull();

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity"]') as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      await settle();

      expect(fixture.nativeElement.querySelector('select[aria-label="Unit"]')).not.toBeNull();
    });

    it('surfaces matching suggestions once two characters are typed', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');

      await typeDraft('m');
      expect(pills().length).withContext('one keystroke is noise, not help').toBe(0);

      await typeDraft('mil');
      expect(pills().map((pill) => pill.textContent!.trim())).toContain('milk');
    });

    it('a tapped suggestion fills the field and writes NOTHING, keeping the details set so far', async () => {
      // Owner decision 2026-08-25, reversing the original: tapping used to add
      // immediately, which committed whatever quantity, unit and assignee
      // happened to be set at that instant — so anything you meant to adjust
      // first was decided for you. Now the chip is a completion aid and the
      // commit button is the only control that writes.
      const added: [string, string, number | null | undefined, string | null | undefined, string | null | undefined][] = [];
      await setup(
        emptyGeneral,
        [],
        () => Promise.resolve(null),
        (listId, name, quantity, unit, assignedTo) => {
          added.push([listId, name, quantity, unit, assignedTo]);
          return Promise.resolve(true);
        },
      );
      await openAddSheet('General');

      const qty = fixture.nativeElement.querySelector('input[aria-label="Quantity"]') as HTMLInputElement;
      qty.value = '2';
      qty.dispatchEvent(new Event('input'));
      // TWO cycles: the first commits the model, and the detectChanges that
      // follows is what CREATES the unit select — so its ngModel has not
      // registered yet. A change dispatched sooner is silently dropped.
      await settle();
      await settle();

      const unit = fixture.nativeElement.querySelector('select[aria-label="Unit"]') as HTMLSelectElement;
      unit.value = 'lb';
      unit.dispatchEvent(new Event('change'));
      await settle();

      await typeDraft('mil');
      pills().find((pill) => pill.textContent!.trim() === 'milk')!.click();
      await settle();
      await settle();

      expect(added).withContext('a chip must not write').toEqual([]);
      expect(itemInput().value).withContext('it fills the field with the full term').toBe('milk');

      // The details set BEFORE the tap survive it — the entire point of the
      // change, and the half a fill-only implementation could still get wrong
      // by resetting the sheet.
      expect(qty.value).withContext('quantity survives the tap').toBe('2');
      expect((fixture.nativeElement.querySelector('select[aria-label="Unit"]') as HTMLSelectElement).value)
        .withContext('unit survives the tap')
        .toBe('lb');

      // And the commit button now describes what pressing it will do.
      expect(commitButton().textContent!.trim()).toContain('2 lb milk');
      expect(commitButton().disabled).toBeFalse();
    });

    it('keeps the draft when the add is refused', async () => {
      // The F-239 rule: a refusal must not eat what was typed, because the
      // typed text is how the user retries.
      //
      // This drove a suggestion CHIP until 2026-08-25, when chips stopped
      // writing at all — a chip can no longer be refused, so the assertion had
      // nothing left to test and would have passed forever. Retargeted to the
      // commit button, which is now the only path a refusal can come back on,
      // rather than deleted: the invariant is still real, it just moved.
      await setup(emptyGeneral, [], () => Promise.resolve(null), () => Promise.resolve(false));
      await openAddSheet('General');
      await typeDraft('milk');

      commitButton().click();
      await settle();
      await settle();

      expect(itemInput().value).toBe('milk');
    });

    it('greys out a term the list already holds instead of hiding it', async () => {
      // Hiding it would read as "the vocabulary does not have milk"; the point
      // is to tell the user it is already there.
      await setup([
        { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [item({ id: 'i1', name: 'milk' })] },
      ]);
      await openAddSheet('General');
      await typeDraft('mil');

      const already = allPills().find((pill) => pill.textContent!.includes('milk'))!;
      expect(already.textContent!.trim()).toBe('✓ milk');
      expect(already.disabled).withContext('an already-added term is not tappable').toBeTrue();
      expect(already.getAttribute('aria-label')).toBe('milk is already on this list');

      // …while its longer relatives stay live.
      expect(pills().map((pill) => pill.textContent!.trim())).toContain('oat milk');
    });

    it('does not add an already-listed term even if the click gets through', async () => {
      // The disabled attribute is presentation; the component enforces it.
      const added: string[] = [];
      await setup(
        [{ id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [item({ id: 'i1', name: 'Milk' })] }],
        [],
        () => Promise.resolve(null),
        (_listId, name) => {
          added.push(name);
          return Promise.resolve(true);
        },
      );
      await openAddSheet('General');
      await typeDraft('mil');

      allPills().find((pill) => pill.disabled)!.click();
      await settle();

      expect(added).toEqual([]);
    });

    it('shows nothing for a term the vocabulary does not know', async () => {
      await setup(emptyGeneral);
      await openAddSheet('General');
      await typeDraft('xylophone');

      expect(pills().length).toBe(0);
    });
  });

  describe('shop mode (design 4g)', () => {
    /** The aisle headings, label only — the heading also carries its count. */
    function aisleLabels(): string[] {
      return Array.from(
        fixture.nativeElement.querySelectorAll('section[aria-label="Your shopping items"] h3'),
      ).map((heading) => ((heading as HTMLElement).querySelector('span') as HTMLElement).textContent!.trim());
    }

    /** An aisle's fold toggle, by label. */
    function aisleToggle(label: string): HTMLButtonElement {
      return Array.from(
        fixture.nativeElement.querySelectorAll('section[aria-label="Your shopping items"] h3 button'),
      ).find((button) => (button as HTMLElement).textContent!.includes(label)) as HTMLButtonElement;
    }

    /** The item names as rendered, in order. */
    function shopNames(): string[] {
      return Array.from(
        fixture.nativeElement.querySelectorAll('section[aria-label="Your shopping items"] li'),
      ).map((row) => ((row as HTMLElement).querySelector('span > span') as HTMLElement).textContent!.trim());
    }

    function shopItem(overrides: Partial<ShoppingItem> & { listName: string }): ReturnType<ShoppingStore['myItems']>[number] {
      const { listName, ...rest } = overrides;
      return { ...item(rest), listName };
    }

    function enterShop(): void {
      (fixture.nativeElement.querySelectorAll('button')[1] as HTMLButtonElement).click();
      fixture.detectChanges();
    }

    it('shows the ring, the items-left line, and the list span', async () => {
      await setup([], [
        shopItem({ id: 'i1', name: 'chicken', listId: 'l2', listName: 'Saturday dinner', checkedAt: new Date() }),
        shopItem({ id: 'i2', name: 'ice', listId: 'l1', listName: 'General' }),
        shopItem({ id: 'i3', name: 'buns', listId: 'l1', listName: 'General' }),
      ]);
      enterShop();

      const text = fixture.nativeElement.textContent as string;
      expect(text).toContain('1/3');
      expect(text).toContain('2 items left');
      expect(text).toContain('Assigned to you across 2 lists');
    });

    it('centres the count on the ring', async () => {
      // The measured 2026-08-25 defect: the count was a SIBLING of the ring,
      // dragged back over it by a negative margin whose value encoded both the
      // ring width and the flex gap (4.75rem = 64px + 12px). The gap is 4
      // (16px), so the correct number was 5rem and the count sat 3.99px right
      // of centre — measured in a browser, not inferred. The gap changed and
      // the magic number did not follow it.
      //
      // The fix puts both in one relative box and centres the label with
      // `inset-0`, which has nothing to encode and so cannot drift. This spec
      // measures the geometry rather than reading the classes, so it fails for
      // ANY reason the count stops being centred — Karma loads src/styles.css,
      // so the real Tailwind CSS is applied here.
      await setup([], [
        shopItem({ id: 'i1', name: 'chicken', listName: 'Saturday dinner', checkedAt: new Date() }),
        shopItem({ id: 'i2', name: 'ice', listName: 'General' }),
      ]);
      enterShop();

      const ring = fixture.nativeElement.querySelector('svg[viewBox="0 0 64 64"]') as SVGSVGElement;
      const label = ring.parentElement!.querySelector('span') as HTMLElement;
      expect(label.textContent!.trim()).withContext('found the count, not some other span').toBe('1/2');

      const ringBox = ring.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      const offBy = Math.abs(
        labelBox.left + labelBox.width / 2 - (ringBox.left + ringBox.width / 2),
      );

      expect(ringBox.width).withContext('the ring rendered at its real size').toBe(64);
      expect(offBy).withContext(`the count is ${offBy.toFixed(2)}px off the ring centre`).toBeLessThan(1);
    });

    it('keeps the aisle rows compact', async () => {
      // Owner feedback 2026-08-25: the rows felt large and far apart. Measured
      // at 390px with six items, the row was 75.5px and six filled 493px — a
      // lot of scrolling for a list you work through one item at a time.
      // Tightened to ~61px (six ≈ 386px, −22%): padding 16→10, gap 14→12,
      // radius 16→12, checkbox 28→24, name 17→15px, caption 12→11px.
      //
      // Pinned by MEASUREMENT rather than by asserting class names, so it
      // survives a refactor that keeps the look and fails one that quietly
      // restores the bulk.
      await setup([], [
        shopItem({ id: 'i1', name: 'coffee beans', quantity: 2, unit: 'lb', listName: 'Saturday dinner' }),
        shopItem({ id: 'i2', name: 'ice', listName: 'General' }),
      ]);
      enterShop();

      const row = fixture.nativeElement.querySelector('section[aria-label="Your shopping items"] li') as HTMLElement;
      const height = row.getBoundingClientRect().height;

      // The lower bound is the guard-the-guard half: if the stylesheet failed
      // to load, an unstyled row would be far shorter and the upper bound alone
      // would pass for entirely the wrong reason.
      expect(height).withContext(`row is ${height.toFixed(1)}px — styles did not load?`).toBeGreaterThan(45);
      expect(height).withContext(`row is ${height.toFixed(1)}px, back toward the old 75.5px`).toBeLessThan(68);

      // The caption is what makes a row two lines, and it stays (owner call).
      expect(row.textContent).toContain('Saturday dinner');
    });

    it('leads each line with the quantity, bold, and names the source list', async () => {
      await setup([], [
        shopItem({ id: 'i1', name: 'chicken', quantity: 2.5, unit: 'lb', listName: 'Saturday dinner' }),
      ]);
      enterShop();

      const row = fixture.nativeElement.querySelector('section[aria-label="Your shopping items"] li') as HTMLElement;
      const qty = row.querySelector('.font-bold') as HTMLElement;
      expect(qty.textContent!.trim()).toBe('2.5 lb');
      expect(row.textContent).toContain('chicken');
      expect(row.textContent).toContain('Saturday dinner');
    });

    it('celebrates completion and offers the way back to Lists', async () => {
      await setup([], [
        shopItem({ id: 'i1', name: 'chicken', listName: 'General', checkedAt: new Date() }),
      ]);
      enterShop();

      expect(fixture.nativeElement.textContent).toContain('All done 🎉');
      buttonByText('Back to lists').click();
      fixture.detectChanges();

      // Back on Lists: the shop ring is gone.
      expect(fixture.nativeElement.textContent).not.toContain('All done 🎉');
    });

    it('tells an unassigned shopper the truth, not "all done"', async () => {
      // F-100's lesson: an empty state must say what is actually true.
      await setup([]);
      enterShop();

      expect(fixture.nativeElement.textContent).toContain('Nothing on your list');
    });

    it('groups the aisle list by department, in store-walk order with Other last', async () => {
      // The feature: an aisle list is only faster if it is in aisle order.
      // Departments come from the bundled vocabulary (grocery-departments.ts),
      // so nothing is stored and nothing round-trips.
      await setup([], [
        shopItem({ id: 'i1', name: 'sparklers', listName: 'General' }),
        shopItem({ id: 'i2', name: 'milk', listName: 'General' }),
        shopItem({ id: 'i3', name: 'limes', listName: 'General' }),
        shopItem({ id: 'i4', name: 'ground beef', listName: 'General' }),
      ]);
      enterShop();

      // Produce before meat before dairy is the walk, not the alphabet — and
      // 'sparklers' is in no vocabulary, so it lands in Other, last.
      expect(aisleLabels()).toEqual(['Produce', 'Meat & fish', 'Dairy & eggs', 'Other']);
      expect(shopNames()).toEqual(['limes', 'ground beef', 'milk', 'sparklers']);
    });

    it('drops empty aisles rather than rendering bare headings', async () => {
      await setup([], [shopItem({ id: 'i1', name: 'limes', listName: 'General' })]);
      enterShop();

      expect(aisleLabels()).toEqual(['Produce']);
    });

    it('folds an aisle away and leaves the others alone', async () => {
      // Owner request 2026-08-25. Shop opens with everything expanded — the
      // inverse of the Lists view, where collapsed headers are the summary —
      // because in an aisle you want the items. Folding is for departments you
      // have finished or are not walking today.
      await setup([], [
        shopItem({ id: 'i1', name: 'limes', listName: 'General' }),
        shopItem({ id: 'i2', name: 'milk', listName: 'General' }),
      ]);
      enterShop();

      expect(shopNames()).withContext('everything is open on arrival').toEqual(['limes', 'milk']);
      expect(aisleToggle('Produce').getAttribute('aria-expanded')).toBe('true');

      aisleToggle('Produce').click();
      await settle();

      expect(shopNames()).withContext('only produce folded away').toEqual(['milk']);
      expect(aisleToggle('Produce').getAttribute('aria-expanded')).toBe('false');
      expect(aisleToggle('Dairy & eggs').getAttribute('aria-expanded'))
        .withContext('folding one aisle must not touch another')
        .toBe('true');

      // The heading survives, which is what you tap to get it back.
      expect(aisleLabels()).toEqual(['Produce', 'Dairy & eggs']);

      aisleToggle('Produce').click();
      await settle();
      expect(shopNames()).toEqual(['limes', 'milk']);
    });

    it('a folded aisle still says how much is left in it', async () => {
      // The count is the reason you would open it again, so it cannot live
      // inside the part that folds away.
      await setup([], [
        shopItem({ id: 'i1', name: 'limes', listName: 'General' }),
        shopItem({ id: 'i2', name: 'apples', listName: 'General', checkedAt: new Date() }),
      ]);
      enterShop();
      aisleToggle('Produce').click();
      await settle();

      expect(aisleToggle('Produce').textContent!.replace(/\s+/g, ' ').trim())
        .withContext('one of two done, still visible while folded')
        .toContain('1/2');
    });

    it('holds the order while you shop — a check dims in place, it does not move', async () => {
      // Owner request 2026-08-25. The store sorts checked items to the bottom,
      // which is right on arrival and wrong in the aisle: every check made the
      // list jump under the thumb that had just tapped it, so the next item you
      // meant to tap had moved. The order is frozen per component instance now.
      // All produce, so the frozen order is what decides the sequence rather
      // than the aisle grouping that wraps it.
      await setup([], [
        shopItem({ id: 'i1', name: 'limes', listName: 'General' }),
        shopItem({ id: 'i2', name: 'apples', listName: 'General' }),
        shopItem({ id: 'i3', name: 'lettuce', listName: 'General' }),
      ]);
      enterShop();
      expect(shopNames()).toEqual(['limes', 'apples', 'lettuce']);

      // Exactly what the store does when the first item is checked: the same
      // items, re-sorted with the checked one last.
      myItemsSignal.set([
        shopItem({ id: 'i2', name: 'apples', listName: 'General' }),
        shopItem({ id: 'i3', name: 'lettuce', listName: 'General' }),
        shopItem({ id: 'i1', name: 'limes', listName: 'General', checkedAt: new Date() }),
      ]);
      await settle();

      expect(shopNames())
        .withContext('the checked row must stay where the thumb left it')
        .toEqual(['limes', 'apples', 'lettuce']);

      // …and it is visibly done, which is what carries the state now that
      // position no longer does.
      const first = fixture.nativeElement.querySelector('section[aria-label="Your shopping items"] li label') as HTMLElement;
      expect(first.className).toContain('opacity-55');
    });

    it('lands an item that arrives mid-shop at the end, displacing nothing', async () => {
      // Someone else assigns you something while you are in the aisle. It has
      // to go somewhere; the one place it cannot go is above a row you are
      // about to tap.
      // One department again, for the same reason.
      await setup([], [
        shopItem({ id: 'i1', name: 'limes', listName: 'General' }),
        shopItem({ id: 'i2', name: 'lettuce', listName: 'General' }),
      ]);
      enterShop();

      myItemsSignal.set([
        shopItem({ id: 'i3', name: 'apples', listName: 'General' }),
        shopItem({ id: 'i2', name: 'lettuce', listName: 'General' }),
        shopItem({ id: 'i1', name: 'limes', listName: 'General' }),
      ]);

      // BEFORE change detection: the recorder is an effect, so it has not run
      // and `apples` is genuinely unseen. This one-pass window is the only
      // place the unseen-sorts-last rank is observable — asserted here because
      // a mutation that made unseen items sort FIRST passed everything else,
      // the effect having already caught up by the time the DOM was read.
      const midFlush = (
        fixture.componentInstance as unknown as { shopItems(): { name: string }[] }
      ).shopItems();
      expect(midFlush.map((entry) => entry.name))
      .withContext('an unseen item sorts last even before it is recorded')
        .toEqual(['limes', 'lettuce', 'apples']);

      await settle();

      expect(shopNames())
        .withContext('alphabetical would have put apples first; the frozen order wins')
        .toEqual(['limes', 'lettuce', 'apples']);
    });

    it('sinks checked items again on the next arrival', async () => {
      // The other half of the request: freezing is per component instance, and
      // the component is built per navigation (F-113). Arriving with something
      // already checked shows it at the bottom, where the store put it.
      await setup([], [
        shopItem({ id: 'i2', name: 'apples', listName: 'General' }),
        shopItem({ id: 'i1', name: 'limes', listName: 'General', checkedAt: new Date() }),
      ]);
      enterShop();

      expect(shopNames()).withContext("a fresh arrival takes the store's order").toEqual(['apples', 'limes']);
    });

    it('has no FAB — you do not author in the aisle', async () => {
      await setup([], [shopItem({ id: 'i1', name: 'ice', listName: 'General' })]);
      expect(fixture.nativeElement.querySelector('button[aria-label="New list"]')).not.toBeNull();

      enterShop();
      expect(fixture.nativeElement.querySelector('button[aria-label="New list"]')).toBeNull();
    });
  });

  it('keeps the list cards and their rows compact', async () => {
    // Owner feedback 2026-08-25, the same complaint the Shop rows got: the
    // cards felt large and far apart. Measured on the real component before
    // the change — header 69px around a 24px title, item rows 54px, collapsed
    // card 71px — and after: 61 / 48 / 63.
    //
    // The item row stops at py-2 rather than going tighter for a reason worth
    // keeping: the assignee button is h-11 (44px, the iOS floor) pulled in by
    // -m-1.5, so it occupies 32px of layout while keeping its full hit area.
    // At 48px rows those hit areas still do not touch; tighter would overlap
    // them and invite mis-taps in a list people tap down quickly.
    //
    // Measured rather than asserted on class names, so it survives a refactor
    // that keeps the look and fails one that quietly restores the bulk.
    await setup([
      { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [
        item({ id: 'i1', name: 'ice' }),
        item({ id: 'i2', name: 'buns' }),
      ] },
    ]);

    const card = fixture.nativeElement.querySelector('section') as HTMLElement;
    const header = card.querySelector('button[aria-expanded]') as HTMLElement;
    const collapsed = card.getBoundingClientRect().height;
    const headerHeight = header.getBoundingClientRect().height;

    // Lower bounds are the guard-the-guard half: with no stylesheet these
    // would be far shorter, and upper bounds alone would pass for the wrong
    // reason.
    expect(headerHeight).withContext(`header is ${headerHeight.toFixed(1)}px — styles did not load?`).toBeGreaterThan(45);
    expect(headerHeight).withContext(`header is ${headerHeight.toFixed(1)}px, back toward the old 69px`).toBeLessThan(66);
    expect(collapsed).withContext(`collapsed card is ${collapsed.toFixed(1)}px, back toward the old 71px`).toBeLessThan(68);

    await openList('General');
    const row = card.querySelector('li') as HTMLElement;
    const rowHeight = row.getBoundingClientRect().height;

    expect(rowHeight)
      .withContext(`row is ${rowHeight.toFixed(1)}px — either the stylesheet did not load, or it has been tightened past the point the 44px assignee target fits`)
      .toBeGreaterThan(36);
    expect(rowHeight).withContext(`row is ${rowHeight.toFixed(1)}px, back toward the old 54px`).toBeLessThan(52);

    // And the assignee hit areas must not overlap at this density.
    const assign = row.querySelector('button[aria-haspopup="dialog"]') as HTMLElement;
    const assignHeight = assign.getBoundingClientRect().height;
    expect(assignHeight).withContext('the assignee target keeps its 44px floor').toBeGreaterThanOrEqual(44);
    // The real invariant: the 44px target must FIT the row. It does at 48px
    // (the -m-1.5 pulls its 44px box inside the row's 8px padding). Any tighter
    // row and adjacent targets start overlapping — a mis-tap assigns the wrong
    // item, which is worse than a few px of extra height.
    expect(assignHeight).withContext(`a ${assignHeight}px target does not fit a ${rowHeight}px row — neighbours overlap`).toBeLessThanOrEqual(rowHeight);
  });

  describe('private lists', () => {
    // The database is the boundary — audit:e2e:private-lists proves a fellow
    // member reads nothing, by re-read rather than by a status code. These pin
    // the half a probe cannot see: that the UI says which lists are private,
    // offers the choice, and never shows a control the policy would refuse.

    it('names a private list as such, rather than leaving it a silent state', async () => {
      await setup([
        { id: 'l1', name: 'Gifts', createdBy: 'me', isPrivate: true, items: [] },
        { id: 'l2', name: 'General', createdBy: 'me', isPrivate: false, items: [] },
      ]);

      const [first, second] = Array.from(
        fixture.nativeElement.querySelectorAll('section h3'),
      ) as HTMLElement[];
      expect(first.textContent).toContain('Only you');
      expect(first.textContent).toContain('Gifts');
      expect(second.textContent)
        .withContext('a shared list carries no badge')
        .not.toContain('Only you');
    });

    it('offers the choice when creating, and forgets it afterwards', async () => {
      // A sheet that remembered "private" would make the NEXT list secret
      // without saying so — the failure mode worth a spec.
      const addList = jasmine.createSpy('addList').and.returnValue(Promise.resolve('new'));
      await setup([], [], addList);

      (fixture.nativeElement.querySelector('button[aria-label="New list"]') as HTMLButtonElement).click();
      await settle();

      const choice = fixture.nativeElement.querySelector(
        'input[type="checkbox"]',
      ) as HTMLInputElement;
      expect(choice).withContext('the sheet offers privacy at creation').toBeTruthy();
      choice.click();
      await settle();

      const name = fixture.nativeElement.querySelector('input[aria-label="New list name"]') as HTMLInputElement;
      name.value = 'Gifts';
      name.dispatchEvent(new Event('input'));
      await settle();
      (fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement).click();
      await settle();

      expect(addList).toHaveBeenCalledWith('Gifts', true);

      // Reopening starts from shared again.
      (fixture.nativeElement.querySelector('button[aria-label="New list"]') as HTMLButtonElement).click();
      await settle();
      expect((fixture.nativeElement.querySelector('input[type="checkbox"]') as HTMLInputElement).checked)
        .withContext("the next list does not inherit the last one's privacy")
        .toBeFalse();
    });

    it("withholds the privacy toggle on somebody else's list", async () => {
      // F-106: a control the policy would refuse is withdrawn, not disabled and
      // left to fail. RLS restricts the update to the creator either way.
      await setup([{ id: 'l1', name: 'Theirs', createdBy: 'u2', isPrivate: false, items: [] }]);
      await openList('Theirs');
      expect(fixture.nativeElement.textContent).not.toContain('Make it only mine');
    });

    it('offers it on your own', async () => {
      await setup([{ id: 'l1', name: 'Mine', createdBy: 'me', isPrivate: false, items: [] }]);
      await openList('Mine');
      expect(fixture.nativeElement.textContent).toContain('Make it only mine');
    });

    it('says what the toggle will do, not what the list currently is', async () => {
      await setup([{ id: 'l1', name: 'Gifts', createdBy: 'me', isPrivate: true, items: [] }]);
      await openList('Gifts');
      expect(fixture.nativeElement.textContent).toContain('Share with the trip');
      expect(fixture.nativeElement.textContent).not.toContain('Make it only mine');
    });
  });

  it('expands and collapses from the header', async () => {
    await setup([
      { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'me' })] },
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

    function listWithNamed(...items: ShoppingItem[]): ShoppingList {
      return { id: 'l1', name: 'General', createdBy: 'me', isPrivate: false, items };
    }

    it('the quantity editor stays inside the card, with the item name readable', async () => {
      // The measured 2026-08-13 regression: the editor's Clear sat 29px
      // outside at 360px with the item name crushed to zero.
      await setup([listWithNamed(item({ id: 'i1', name: 'chicken breasts', quantity: 2, unit: 'lb' }))]);
      constrain();
      await openList('General');

      (
        fixture.nativeElement.querySelector('button[aria-label="Edit quantity of chicken breasts"]') as HTMLButtonElement
      ).click();
      await settle();

      const editorRow = fixture.nativeElement.querySelector('li') as HTMLElement;
      expect(noHorizontalOverflow(editorRow)).toEqual([]);
      expect(editorRow.scrollWidth).toBeLessThanOrEqual(editorRow.clientWidth);

      // The name is the editor's heading — it used to be squeezed to zero
      // width, so you could not see which item you were editing.
      const name = editorRow.querySelector('span') as HTMLElement;
      expect(name.textContent).toContain('chicken breasts');
      expect(name.offsetWidth).toBeGreaterThan(100);
    });

    it('an item row keeps its avatar and delete inside the card', async () => {
      await setup([
        listWithNamed(
          item({ id: 'i1', name: 'a very long shopping item name that must truncate', quantity: 2, unit: 'lb', assignedTo: 'u2' }),
        ),
      ]);
      constrain();
      await openList('General');

      // Controls only: the name's quantity suffix is INSIDE a truncating span,
      // so its rect legitimately extends past the clip — measuring it would
      // flag clipped-by-design text as overflow.
      const row = fixture.nativeElement.querySelector('li') as HTMLElement;
      const rowRight = row.getBoundingClientRect().right;
      const escaped = Array.from(row.querySelectorAll<HTMLElement>('input, select, button'))
        .filter((el) => el.getBoundingClientRect().right > rowRight + 0.5)
        .map((el) => el.tagName);
      expect(escaped).toEqual([]);
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    });
  });
});
