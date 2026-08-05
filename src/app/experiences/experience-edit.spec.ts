import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { ExperienceService } from '../dashboard/experience.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from './member-invites.service';
import { ExperienceContext } from './experience-context';
import { ExperienceDetailStore } from './experience-detail.store';

/**
 * F-142's client half. `experience-edit.mjs` proves the RPC's boundary and
 * `edit-permissions-e2e.mjs` proves a non-creator is refused; this proves the
 * store in front of them — the part nobody has clicked, because signing a
 * browser in needs a password.
 *
 * The behaviour that matters on failure is that the modal stays open. A save
 * that closed the form and then reported an error would throw away everything
 * the user typed, for a failure retrying can fix.
 */
describe('ExperienceDetailStore — editing an experience (F-142)', () => {
  const MINE = 'u1';
  // No name: an experience cannot be renamed after creation, and the input
  // type has no field for it.
  const EDIT = { location: 'Osaka', startDate: '2026-08-11', endDate: '2026-08-15' };

  let updateExperience: jasmine.Spy;
  let store: ExperienceDetailStore;

  function setup(createdBy = MINE): ExperienceDetailStore {
    updateExperience = jasmine.createSpy('updateExperience').and.resolveTo({ id: 'e1' });

    TestBed.configureTestingModule({
      providers: [
        ExperienceDetailStore,
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: { updateExperience, deleteExperience: () => Promise.resolve() },
        },
        { provide: AuthService, useValue: { userId: () => MINE } },
        { provide: FriendsService, useValue: { friends: signal([]) } },
        {
          provide: MemberInvitesService,
          useValue: { pendingForExperience: () => Promise.resolve([]), invite: () => Promise.resolve(), revoke: () => Promise.resolve() },
        },
        {
          provide: ExperienceContext,
          useValue: { experience: { id: 'e1', createdBy, members: [] } },
        },
      ],
    });

    return TestBed.inject(ExperienceDetailStore);
  }

  it('saves through the service and closes the form', async () => {
    store = setup();
    store.openEditExperience();

    const saved = await store.saveExperience(EDIT);

    expect(saved).toBeTrue();
    expect(updateExperience).toHaveBeenCalledWith('e1', EDIT);
    expect(store.editingExperience()).toBeFalse();
    expect(store.editExperienceError()).toBeNull();
  });

  it('keeps the form open and explains itself when the save fails', async () => {
    store = setup();
    store.openEditExperience();
    updateExperience.and.rejectWith(new Error('network'));

    const saved = await store.saveExperience(EDIT);

    expect(saved).toBeFalse();
    // Closing here would discard the user's typing for a retryable failure.
    expect(store.editingExperience()).toBeTrue();
    expect(store.editExperienceError()).toBeTruthy();
  });

  it('translates a length violation into something actionable', async () => {
    // The location column's check constraint is the backstop for the input's
    // maxlength; "Try again" cannot fix a location that is too long.
    store = setup();
    store.openEditExperience();
    updateExperience.and.rejectWith({
      code: '23514',
      message: 'new row for relation "experiences" violates check constraint "experiences_location_length"',
    });

    await store.saveExperience(EDIT);

    expect(store.editExperienceError()).toContain('too long');
  });

  it('refuses to save an experience the user did not create', async () => {
    // The RPC refuses this too; not offering it is what stops the UI
    // promising an edit the server will reject.
    store = setup('someone-else');
    store.openEditExperience();

    const saved = await store.saveExperience(EDIT);

    expect(saved).toBeFalse();
    expect(updateExperience).not.toHaveBeenCalled();
  });

  it('clears a previous error when the form is reopened', async () => {
    store = setup();
    store.openEditExperience();
    updateExperience.and.rejectWith(new Error('network'));
    await store.saveExperience(EDIT);
    expect(store.editExperienceError()).toBeTruthy();

    store.closeEditExperience();
    store.openEditExperience();

    expect(store.editExperienceError()).toBeNull();
  });

  it('ignores a second save while one is already in flight', async () => {
    store = setup();
    store.openEditExperience();
    let release: (value: { id: string }) => void = () => undefined;
    updateExperience.and.returnValue(new Promise((resolve) => (release = resolve)));

    const first = store.saveExperience(EDIT);
    const second = await store.saveExperience(EDIT);

    expect(second).toBeFalse();
    expect(updateExperience).toHaveBeenCalledTimes(1);

    release({ id: 'e1' });
    await first;
  });
});
