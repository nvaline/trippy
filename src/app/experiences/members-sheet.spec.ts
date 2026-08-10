import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceContext } from './experience-context';
import { ItineraryStore } from './itinerary.store';
import { ExpensesStore } from './expenses.store';
import { IdeasStore } from './ideas.store';
import { TimelinePhotoStore } from './timeline-photo.store';
import { ExperienceChatStore } from './experience-chat.store';
import { ShoppingStore } from './shopping.store';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceMember, MemberRole } from '../dashboard/experience';
import { experienceDetailStoreStub, expensesStoreStub, itineraryStoreStub } from '../../testing/store-stubs';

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
          { provide: ExperienceChatStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ShoppingStore, useValue: { refresh: jasmine.createSpy('refresh') } },
        ],
      },
    });

    await TestBed.configureTestingModule({
      imports: [ExperienceDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ExperienceService, useValue: { loadFailed: signal(false) } },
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
});
