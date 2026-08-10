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

  async function setup(lists: ShoppingList[], myItems: ReturnType<ShoppingStore['myItems']> = []): Promise<void> {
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

  it('disables the checkbox on an item assigned to someone else', async () => {
    await setup([
      {
        id: 'l1',
        name: 'General',
        createdBy: 'me',
        items: [item({ id: 'i1', name: 'charcoal', assignedTo: 'u2' }), item({ id: 'i2', name: 'ice', assignedTo: 'me' })],
      },
    ]);

    // The server would refuse the press; the box must not offer it.
    expect(checkbox('charcoal').disabled).toBeTrue();
    expect(checkbox('ice').disabled).toBeFalse();
  });

  it('offers only the roster in the assignment picker', async () => {
    await setup([{ id: 'l1', name: 'General', createdBy: 'me', items: [item({})] }]);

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

    const sections = Array.from(fixture.nativeElement.querySelectorAll('section')) as HTMLElement[];
    const mine = sections.find((section) => section.textContent!.includes('Mine'))!;
    const theirs = sections.find((section) => section.textContent!.includes('Theirs'))!;

    expect(mine.textContent).toContain('Delete');
    expect(theirs.textContent).not.toContain('Delete');
  });
});
