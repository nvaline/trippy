import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { ExperienceDetailComponent } from './experience-detail.component';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';
import { ExperienceChatStore } from './experience-chat.store';
import { ItineraryStore } from './itinerary.store';
import { IdeasStore } from './ideas.store';
import { ExpensesStore } from './expenses.store';
import { TimelinePhotoStore } from './timeline-photo.store';
import { ExperienceService } from '../dashboard/experience.service';

/**
 * The edit-experience form, submitted with a date range that cannot hold.
 *
 * The last of the seventeen forms in `scripts/form-contract.test.mjs`'s
 * registry, and the one whose refusal costs the most to get wrong: the name is
 * **not editable** (see `ACCEPTED.md`), so this modal is the only way to correct
 * an experience at all, and the dates it edits are what the itinerary's day grid
 * is generated from.
 *
 * `experience-edit.spec.ts` already covers the store — that a *failed save*
 * keeps the modal open rather than discarding the edit. This covers the layer in
 * front of it: a range the form itself refuses must never reach the store, and
 * must say which pair is wrong while both halves are still on screen.
 *
 * The harness replaces the component's own `providers` array wholesale via
 * `overrideComponent`, because component-level providers shadow anything the
 * TestBed supplies — the six stores would otherwise be constructed for real and
 * reach for Supabase on the way up.
 */
describe('edit experience — what happens when the range is refused', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;
  let saved: unknown[];
  let editingExperience: ReturnType<typeof signal<boolean>>;

  const experience = {
    id: 'exp-1',
    name: 'Tahoe Trip 2026',
    location: 'Lake Tahoe, CA',
    startDate: '2026-08-10',
    endDate: '2026-08-14',
    createdBy: 'me',
    members: [{ id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500' }],
  };

  function control(name: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`[formcontrolname="${name}"]`);
  }

  function type(name: string, value: string): void {
    const input = control(name);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function messages(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('form [role="alert"]')).map((p) =>
      (p as HTMLElement).textContent!.trim(),
    );
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    saved = [];
    editingExperience = signal(false);

    const storeStub = {
      editingExperience,
      isCreator: signal(true),
      savingExperience: signal(false),
      editExperienceError: signal<string | null>(null),
      openEditExperience: () => editingExperience.set(true),
      closeEditExperience: () => editingExperience.set(false),
      saveExperience: (input: unknown) => {
        saved.push(input);
        return Promise.resolve(true);
      },
      // The rest of the shell's surface — none of it exercised here, but the
      // template reads all of it on every render.
      invitingOpen: signal(false),
      inviteLink: signal<string | null>(null),
      inviteExpiresAt: signal<Date | null>(null),
      inviteLoading: signal(false),
      inviteError: signal<string | null>(null),
      inviteCopied: signal(false),
      revokingInvite: signal(false),
      invitableFriends: signal([]),
      pendingFriendInvites: signal([]),
      pendingInvitesLoadFailed: signal(false),
      friendInviteError: signal<string | null>(null),
      sendingFriendInviteIds: signal(new Set<string>()),
      revokingFriendInviteIds: signal(new Set<string>()),
      confirmingExperienceDelete: signal(false),
      deletingExperience: signal(false),
      deleteExperienceError: signal<string | null>(null),
      openInviteModal: jasmine.createSpy('openInviteModal'),
      closeInviteModal: jasmine.createSpy('closeInviteModal'),
      copyInviteLink: jasmine.createSpy('copyInviteLink'),
      revokeInviteLink: jasmine.createSpy('revokeInviteLink'),
      sendFriendInvite: jasmine.createSpy('sendFriendInvite'),
      revokeFriendInvite: jasmine.createSpy('revokeFriendInvite'),
      deleteExperience: jasmine.createSpy('deleteExperience'),
    };

    const itineraryStub = {
      itinerary: signal([]),
      refresh: jasmine.createSpy('refresh'),
      selectedItem: signal(null),
      // F-114 added these two shell-rendered states for a selected item the
      // store has never loaded.
      loadingSelectedItem: signal(false),
      selectedItemUnavailable: signal(false),
      editingItemId: signal<string | null>(null),
      savingItem: signal(false),
      confirmingDelete: signal(false),
      pendingConflict: signal(null),
      pendingTarget: signal(null),
      invitingToItemId: signal<string | null>(null),
      invitingMembers: signal(false),
      inviteMembersError: signal<string | null>(null),
      inviteCandidates: signal([]),
      selectedInviteCandidateIds: signal(new Set<string>()),
      attendingMembers: signal([]),
      pendingAttendees: signal([]),
      hasJoined: signal(false),
      isResponding: () => false,
      myPendingAttendee: () => null,
      closeItemModal: jasmine.createSpy('closeItemModal'),
      cancelEditingItem: jasmine.createSpy('cancelEditingItem'),
      cancelPendingConflict: jasmine.createSpy('cancelPendingConflict'),
      resolvePendingConflictByRemovingConflicts: jasmine.createSpy('resolve'),
      deleteSelectedItem: jasmine.createSpy('deleteSelectedItem'),
      joinSelectedItem: jasmine.createSpy('joinSelectedItem'),
      leaveSelectedItem: jasmine.createSpy('leaveSelectedItem'),
      openInviteMembersPicker: jasmine.createSpy('openInviteMembersPicker'),
      closeInviteMembersPicker: jasmine.createSpy('closeInviteMembersPicker'),
      toggleInviteCandidate: jasmine.createSpy('toggleInviteCandidate'),
      sendSelectedInvites: jasmine.createSpy('sendSelectedInvites'),
      respondToInvite: jasmine.createSpy('respondToInvite'),
    };

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          { provide: ExperienceContext, useValue: { experience, days: () => ['2026-08-10'] } },
          { provide: ExperienceDetailStore, useValue: storeStub },
          { provide: ItineraryStore, useValue: itineraryStub },
          { provide: ExpensesStore, useValue: { myBalanceCents: signal(0), refresh: jasmine.createSpy('refresh') } },
          { provide: IdeasStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: TimelinePhotoStore, useValue: { refresh: jasmine.createSpy('refresh') } },
          { provide: ExperienceChatStore, useValue: { refresh: jasmine.createSpy('refresh') } },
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
    await fixture.whenStable();
    fixture.detectChanges();

    // Opened through the real control rather than by setting the signal: it is
    // the *component's* openEditExperience that seeds the form from the
    // experience, and flipping the store's flag alone renders an empty modal.
    (fixture.nativeElement.querySelector('[aria-label="Edit experience"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('opens on the experience it is editing, so nothing below passes vacuously', () => {
    expect(control('location').value).toBe('Lake Tahoe, CA');
    expect(control('startDate').value).toBe('2026-08-10');
  });

  it('refuses an end date before the start, and says so', async () => {
    type('endDate', '2026-08-01');
    await submit();

    expect(saved).toEqual([]);
    expect(messages()).toEqual(["The end date can't be before the start date."]);
  });

  it('keeps both dates and the location on screen when it refuses', async () => {
    type('location', 'Osaka, Japan');
    type('endDate', '2026-08-01');
    await submit();

    // Both halves of the pair have to stay visible: only seeing them together
    // tells the user which one to move.
    expect(control('startDate').value).toBe('2026-08-10');
    expect(control('endDate').value).toBe('2026-08-01');
    expect(control('location').value).toBe('Osaka, Japan');
  });

  it('refuses a cleared start date rather than saving an open-ended trip', async () => {
    // start_date is what experienceDays() generates the itinerary grid from;
    // an experience without one has no grid at all.
    type('startDate', '');
    await submit();

    expect(saved).toEqual([]);
  });

  it('keeps the modal open on a refusal', async () => {
    type('endDate', '2026-08-01');
    await submit();

    expect(fixture.nativeElement.querySelector('form')).not.toBeNull();
  });

  it('saves once the range holds, treating a blank end as a one-day trip', async () => {
    type('endDate', '');
    await submit();

    expect(saved).toEqual([
      { location: 'Lake Tahoe, CA', startDate: '2026-08-10', endDate: '2026-08-10' },
    ]);
  });
});
