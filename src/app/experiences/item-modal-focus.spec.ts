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
import { ItineraryItem } from '../dashboard/experience';

/**
 * Where focus lands after a self-removing control in the item modal (F-221).
 *
 * ModalDirective's own spec proves the *backstop* — that focus never escapes to
 * <body>, so Escape and the Tab trap keep working whatever a caller does. This
 * proves the layer above it: that these five sites place focus **deliberately**
 * on the right control, following photo-detail's convention, so the rescue is
 * belt-and-braces rather than the only thing holding it up.
 *
 * The load-bearing choice is the delete confirm: entering it focuses **Cancel**,
 * not the destructive "Confirm delete", so the reflex Enter after a two-step
 * confirm appears cannot delete the event by momentum (F-084/F-062).
 */
describe('itinerary item modal — focus after a control swaps out (F-221)', () => {
  let fixture: ComponentFixture<ExperienceDetailComponent>;

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-700' };

  const item: ItineraryItem = {
    id: 'item-1',
    title: 'Ramen at Ichiran',
    date: '2026-08-10',
    startTime: '19:00',
    endTime: '20:00',
    owner: me,
    private: false,
    attendees: [],
    sourceIdeaId: null,
  };

  function activeText(): string {
    return (document.activeElement?.textContent ?? '').trim();
  }

  function button(label: string): HTMLButtonElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) => (b as HTMLButtonElement).textContent!.trim() === label,
    ) as HTMLButtonElement;
  }

  /** Let afterNextRender's focus callback run, then re-sync the view. */
  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    const editingItemId = signal<string | null>(null);
    const confirmingDelete = signal(false);
    const invitingToItemId = signal<string | null>(null);

    const itineraryStub = {
      itinerary: signal([item]),
      refresh: jasmine.createSpy('refresh'),
      selectedItem: signal(item),
      // Added by F-114: the shell renders a loading and an unavailable state
      // for a selected item this store has never loaded.
      loadingSelectedItem: signal(false),
      selectedItemUnavailable: signal(false),
      editingItemId,
      confirmingDelete,
      invitingToItemId,
      savingItem: signal(false),
      pendingConflict: signal(null),
      pendingTarget: signal(null),
      invitingMembers: signal(false),
      inviteMembersError: signal<string | null>(null),
      selectedInviteCandidateIds: signal(new Set<string>()),
      attendingMembers: () => [me],
      pendingAttendees: () => [],
      inviteCandidates: () => [{ id: 'friend', displayName: 'Bo', initials: 'BO', color: 'bg-teal-700' }],
      hasJoined: () => false,
      isResponding: () => false,
      myPendingAttendee: () => null,
      closeItemModal: jasmine.createSpy('closeItemModal'),
      // These two are what the component's focus handlers call through to; they
      // must actually flip the signals so the swapped-in markup renders.
      startEditingSelectedItem: () => editingItemId.set(item.id),
      cancelEditingItem: () => editingItemId.set(null),
      editItem: jasmine.createSpy('editItem'),
      deleteSelectedItem: jasmine.createSpy('deleteSelectedItem'),
      openInviteMembersPicker: (id: string) => invitingToItemId.set(id),
      closeInviteMembersPicker: () => invitingToItemId.set(null),
      toggleInviteCandidate: jasmine.createSpy('toggleInviteCandidate'),
      sendSelectedInvites: jasmine.createSpy('sendSelectedInvites'),
      joinSelectedItem: jasmine.createSpy('joinSelectedItem'),
      leaveSelectedItem: jasmine.createSpy('leaveSelectedItem'),
      respondToInvite: jasmine.createSpy('respondToInvite'),
    };

    const noopStore = { refresh: jasmine.createSpy('refresh') };

    TestBed.overrideComponent(ExperienceDetailComponent, {
      set: {
        providers: [
          {
            provide: ExperienceContext,
            useValue: {
              experience: { id: 'exp-1', name: 'Tahoe', members: [me] },
              days: () => ['2026-08-10'],
              isMe: (m: { id: string }) => m.id === 'me',
            },
          },
          {
            provide: ExperienceDetailStore,
            useValue: {
              isCreator: signal(false),
              editingExperience: signal(false),
              savingExperience: signal(false),
              editExperienceError: signal<string | null>(null),
              invitingOpen: signal(false),
              inviteLink: signal<string | null>(null),
              inviteExpiresAt: signal<Date | null>(null),
              inviteLoading: signal(false),
              inviteError: signal<string | null>(null),
              inviteCopied: signal(false),
              revokingInvite: signal(false),
              confirmingRevoke: signal(false),
              invitableFriends: signal([]),
              pendingFriendInvites: signal([]),
              pendingInvitesLoadFailed: signal(false),
              friendInviteError: signal<string | null>(null),
              sendingFriendInviteIds: signal(new Set<string>()),
              revokingFriendInviteIds: signal(new Set<string>()),
              confirmingExperienceDelete: signal(false),
              deletingExperience: signal(false),
              deleteExperienceError: signal<string | null>(null),
            },
          },
          { provide: ItineraryStore, useValue: itineraryStub },
          { provide: ExpensesStore, useValue: { myBalanceCents: signal(0), refresh: jasmine.createSpy('refresh') } },
          { provide: IdeasStore, useValue: noopStore },
          { provide: TimelinePhotoStore, useValue: noopStore },
          { provide: ExperienceChatStore, useValue: noopStore },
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
    await settle();
  });

  it('opens the item modal for an owned event, so the controls below exist', () => {
    expect(button('Edit event')).toBeTruthy();
    expect(button('Delete event')).toBeTruthy();
  });

  it('focuses Cancel — not the destructive confirm — when Delete is pressed', async () => {
    button('Delete event').click();
    await settle();

    // The whole point: the reflex Enter after the confirm appears must hit
    // Cancel, never "Confirm delete" (F-084).
    expect(activeText()).toBe('Cancel');
    expect(activeText()).not.toBe('Confirm delete');
  });

  it('returns focus to Delete event when the confirm is cancelled', async () => {
    button('Delete event').click();
    await settle();
    button('Cancel').click();
    await settle();

    expect(activeText()).toBe('Delete event');
  });

  it('focuses the title field when the edit form opens', async () => {
    button('Edit event').click();
    await settle();

    const active = document.activeElement as HTMLElement;
    expect(active.tagName).toBe('INPUT');
    expect(active).toBe(fixture.nativeElement.querySelector('input[maxlength="120"]'));
  });

  it('returns focus to Edit event when the edit is cancelled', async () => {
    button('Edit event').click();
    await settle();
    button('Cancel').click();
    await settle();

    expect(activeText()).toBe('Edit event');
  });

  it('moves focus into the invite picker when it opens', async () => {
    button('+ Invite more people').click();
    await settle();

    // The first candidate toggle is inside the picker region; landing anywhere
    // inside it keeps the trap intact, which is what matters.
    const region = fixture.nativeElement.querySelector('.bg-gray-50.dark\\:bg-gray-800');
    expect(region?.contains(document.activeElement)).toBeTrue();
  });
});
