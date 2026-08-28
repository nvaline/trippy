import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceContext } from './experience-context';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { ExpensesStore } from '../expenses/expenses.store';
import { IdeasStore } from '../ideas/ideas.store';
import { TimelinePhotoStore } from '../timeline/timeline-photo.store';
import { ExperienceChatStore } from '../chat/experience-chat.store';
import { ShoppingStore } from '../shopping/shopping.store';
import { TravelPlansStore } from '../travel/travel-plans.store';
import { ExperienceService } from '../../dashboard/experience.service';
import { ExperienceMember, MemberRole } from '../../dashboard/experience';
import { experienceChatStoreStub,
  experienceDetailStoreStub,
  experienceServiceStub,
  expensesStoreStub,
  itineraryStoreStub, travelPlansStoreStub } from '../../../testing/store-stubs';

/**
 * The members sheet's permission rules (F-236, F-144).
 *
 * These are pinned because they fail *silently*. A Remove button rendered for
 * someone who may not press it is not an error anyone sees until the server
 * refuses; a Leave button missing from your own row is a door that simply is
 * not there, which is the finding this feature exists to close. The store
 * re-checks every one of these before it calls anything — the template is the
 * offer, not the guarantee — so these specs are about what is *offered*.
 */
describe('members sheet', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;

  function member(id: string, role: MemberRole = 'member'): ExperienceMember {
    return {
      id,
      displayName: id === 'me' ? 'Me' : id,
      initials: id.slice(0, 2).toUpperCase(),
      color: 'bg-indigo-700',
      role,
    };
  }

  async function render(
    members: ExperienceMember[],
    overrides: Partial<ReturnType<typeof experienceDetailStoreStub>> = {},
  ): Promise<void> {
    const experience = {
      id: 'e1',
      name: 'Kyoto',
      location: 'Kyoto, JP',
      startDate: '2026-09-01',
      endDate: '2026-09-03',
      createdBy: 'owner',
      members,
    };

    // The detail component provides its stores itself, so they are overridden
    // on the component rather than in the TestBed — the same harness
    // experience-header-collapse.spec.ts established.
    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          {
            provide: ExperienceContext,
            useValue: {
              experience,
              days: () => ['2026-09-01'],
              isMe: (m: ExperienceMember) => m.id === 'me',
              resolveAuthorOrNull: () => null,
            },
          },
          {
            provide: ExperienceDetailStore,
            useValue: experienceDetailStoreStub({ membersOpen: signal(true), ...overrides }),
          },
          { provide: ItineraryStore, useValue: itineraryStoreStub() },
          { provide: ExpensesStore, useValue: expensesStoreStub() },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: experienceChatStoreStub() },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TravelPlansStore, useValue: travelPlansStoreStub() },
        ],
      },
    });

    await TestBed.configureTestingModule({
      imports: [ExperienceDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ExperienceService, useValue: experienceServiceStub() },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map() as never } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ExperienceDetailComponent);
    fixture.detectChanges();
  }

  const buttons = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('button'));
  const labelled = (text: string) => buttons().filter((b) => b.textContent!.trim() === text);
  const removeFor = (name: string) =>
    fixture.nativeElement.querySelector(`button[aria-label="Remove ${name}"]`) as HTMLButtonElement | null;

  it('lists every member', async () => {
    await render([member('owner', 'owner'), member('me'), member('casey')]);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('owner');
    expect(text).toContain('casey');
    expect(text).withContext('your own row reads as You').toContain('You');
  });

  it('offers Leave on your row when you are not the owner', async () => {
    await render([member('owner', 'owner'), member('me')], { canLeave: signal(true) });

    expect(labelled('Leave').length).toBe(1);
  });

  it('offers no Leave to the owner', async () => {
    // The server refuses it ("The owner cannot leave their own experience"),
    // so offering it would be a button that exists only to fail.
    await render([member('me', 'owner'), member('casey')], { canLeave: signal(false) });

    expect(labelled('Leave').length).toBe(0);
  });

  it('offers Remove on other rows only when the viewer may remove', async () => {
    await render([member('owner', 'owner'), member('me'), member('casey')], {
      canRemoveOthers: signal(true),
    });

    expect(removeFor('casey')).withContext('a peer is removable by an admin').not.toBeNull();
  });

  it('never offers Remove on the owner row', async () => {
    // `role <> 'owner'` pins it server-side; the sheet must not imply otherwise.
    await render([member('owner', 'owner'), member('me'), member('casey')], {
      canRemoveOthers: signal(true),
    });

    expect(removeFor('owner')).toBeNull();
  });

  it('offers no Remove at all to a plain member', async () => {
    await render([member('owner', 'owner'), member('me'), member('casey')], {
      canRemoveOthers: signal(false),
    });

    expect(removeFor('casey')).toBeNull();
    expect(removeFor('owner')).toBeNull();
  });

  it('never offers Remove on your own row — that door is Leave', async () => {
    await render([member('me', 'owner'), member('casey')], { canRemoveOthers: signal(true) });

    expect(removeFor('Me')).toBeNull();
  });

  it('offers role controls to the owner, on rows that are not theirs and not the owner row', async () => {
    await render([member('me', 'owner'), member('casey'), member('robin', 'admin')], {
      canManageRoles: signal(true),
      canRemoveOthers: signal(true),
    });

    expect(labelled('Make admin').length).withContext('casey (a member) can be promoted').toBe(1);
    expect(labelled('Remove admin').length).withContext('robin (an admin) can be demoted').toBe(1);
    expect(labelled('Make owner').length).withContext('both non-owner rows can inherit the trip').toBe(2);
  });

  it('offers no role controls to an admin — the server refuses an admin who mints peers', async () => {
    // canManageRoles is owner-only where canRemoveOthers is organiser-wide;
    // an admin gets Remove but must not get Make admin (F-144).
    await render([member('owner', 'owner'), member('me', 'admin'), member('casey')], {
      canManageRoles: signal(false),
      canRemoveOthers: signal(true),
    });

    expect(removeFor('casey')).withContext('an admin may still remove a peer').not.toBeNull();
    expect(labelled('Make admin').length).toBe(0);
    expect(labelled('Make owner').length).toBe(0);
  });

  it('labels an admin row Admin, so a promotion is visible rather than silent', async () => {
    await render([member('owner', 'owner'), member('me'), member('robin', 'admin')]);

    expect((fixture.nativeElement.textContent as string)).toContain('Admin');
  });

  it('confirms Make owner in place before calling anything', async () => {
    // Handing the trip over is not undoable by the caller — only the new owner
    // can hand it back — so a lone tap must not be enough.
    await render([member('me', 'owner'), member('casey')], {
      canManageRoles: signal(true),
      confirmingTransferId: signal('casey'),
    });

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Hand the trip over?');
    expect(labelled('Cancel').length).withContext('the confirmation can be declined').toBeGreaterThan(0);
  });

  it('spells out what removing someone does and does not do, before it happens', async () => {
    // The Remove twin of the Leave warning below, unconditional for the same
    // reason (F-225): balances are lazily loaded, so a computed warning would
    // appear only sometimes — and removal strands a debt the remover needs to
    // know survives, along with the one remedy that still works (the payer
    // marking a share paid after settling outside the app).
    await render([member('me', 'owner'), member('casey')], {
      canRemoveOthers: signal(true),
      confirmingRemovalId: signal<string | null>('casey'),
    });

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('does not settle or erase');
    expect(text).withContext('the surviving remedy is named').toContain('mark their share paid');
    expect(text).withContext('removal, unlike leaving, kills the invite link').toContain('invite link stops working');
  });

  it('spells out what leaving does and does not do, before it happens', async () => {
    // Stated unconditionally rather than computed from a balance: the expenses
    // store is per-page and lazily loaded, so a warning that appeared only
    // sometimes would read as reassurance when it was merely uninformed.
    await render([member('owner', 'owner'), member('me')], {
      canLeave: signal(true),
      confirmingLeave: signal(true),
    });

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('does not settle or erase');
    expect(text).withContext('rejoining is the thing that makes leaving reversible').toContain('rejoin');
  });

  describe('blocking (AS-10)', () => {
    const blockFor = (name: string) =>
      fixture.nativeElement.querySelector(`button[aria-label="Block ${name}"]`) as HTMLButtonElement | null;
    const unblockFor = (name: string) =>
      fixture.nativeElement.querySelector(`button[aria-label="Unblock ${name}"]`) as HTMLButtonElement | null;

    it('offers Block on every row that is not you — organisers included', async () => {
      // The structural catch this pins: Report renders only for
      // non-organisers and Remove replaces it, but blocking is every
      // member's own right, so it lives OUTSIDE that branch chain. An
      // organiser losing Block because they gained Remove would be the
      // regression.
      await render([member('owner', 'owner'), member('me'), member('casey')], {
        canRemoveOthers: signal(true),
      });

      expect(blockFor('casey')).withContext('an organiser can block a peer').not.toBeNull();
      expect(blockFor('owner')).withContext('and even the owner').not.toBeNull();
      expect(blockFor('Me')).withContext('never yourself').toBeNull();
    });

    it('confirms in place, and explains what blocking does and does not do', async () => {
      await render([member('owner', 'owner'), member('me'), member('casey')], {
        confirmingBlockId: signal('casey'),
      });

      const text = fixture.nativeElement.textContent as string;
      expect(text).withContext('what it hides').toContain('hides their photos');
      expect(text).withContext('silence is stated, not implied').toContain("aren't told");
      expect(text).withContext('the money boundary').toContain('expenses are unaffected');
      expect(labelled('Cancel').length).toBeGreaterThan(0);
    });

    it('shows Unblock instead of Block for someone already blocked', async () => {
      await render([member('owner', 'owner'), member('me'), member('casey')], {
        blockedIds: signal<ReadonlySet<string>>(new Set(['casey'])),
      });

      expect(unblockFor('casey')).not.toBeNull();
      expect(blockFor('casey')).toBeNull();
    });
  });
});
