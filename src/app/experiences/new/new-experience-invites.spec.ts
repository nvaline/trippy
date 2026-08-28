import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { NewExperienceComponent } from './new-experience.component';
import { ExperienceService } from '../../dashboard/experience.service';
import { GeocodingService } from '../../map/geocoding.service';
import { LocationSearchService, LocationSuggestion } from '../../shared/location-search.service';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from '../shell/member-invites.service';
import { FriendSummary } from '../../friends/friends';
import { friendsServiceStub, memberInvitesServiceStub } from '../../../testing/store-stubs';

/**
 * The create page's three enhancements: friends invited as part of creating
 * the trip, the dates explained before submit, and the location pick confirmed.
 *
 * The invite half is the one with real stakes. The product's differentiator is
 * that trips are shared, but the create flow used to produce a one-member trip
 * with no prompt to change that — and the two silent behaviours (a blank end
 * date becoming a one-day trip, a keystroke discarding picked coordinates)
 * existed only in code comments. These specs pin that all three are now said
 * out loud.
 *
 * `new-experience-rejection.spec.ts` owns what the form refuses; this file
 * owns what a valid submit goes on to do.
 */
describe('new experience — invites, date summary and the pin line', () => {
  let fixture: ComponentFixture<NewExperienceComponent>;
  let calls: string[];
  let inviteError: Error | null;
  let suggestions: LocationSuggestion[];
  let friends: FriendSummary[];
  let navigations: { commands: unknown[]; state: unknown }[];

  const ADA: FriendSummary = {
    friendshipId: 'f1',
    user: { id: 'ada', displayName: 'Ada Lovelace', initials: 'AL', color: 'bg-indigo-500' },
    since: new Date('2026-08-01'),
  };
  const GRACE: FriendSummary = {
    friendshipId: 'f2',
    user: { id: 'grace', displayName: 'Grace Hopper', initials: 'GH', color: 'bg-emerald-500' },
    since: new Date('2026-08-02'),
  };

  function field(id: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`#${id}`);
  }

  function type(id: string, value: string): void {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function text(): string {
    return (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');
  }

  function chip(name: string): HTMLButtonElement | null {
    return (
      Array.from(fixture.nativeElement.querySelectorAll('button[aria-pressed]')).find((b) =>
        (b as HTMLElement).textContent!.includes(name),
      ) ?? null
    ) as HTMLButtonElement | null;
  }

  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function render(): Promise<void> {
    calls = [];
    inviteError = null;
    suggestions = [];
    navigations = [];

    await TestBed.configureTestingModule({
      imports: [NewExperienceComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: {
            addExperience: () => {
              calls.push('create');
              return Promise.resolve({ id: 'exp-new' });
            },
            updateExperienceCoordinates: () => undefined,
          },
        },
        { provide: GeocodingService, useValue: { persistCoordinates: () => Promise.resolve() } },
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve(suggestions) } },
        { provide: FriendsService, useValue: friendsServiceStub({ friends: signal(friends) }) },
        {
          provide: MemberInvitesService,
          useValue: memberInvitesServiceStub({
            invite: (experienceId: string, inviteeId: string) => {
              calls.push(`invite:${experienceId}:${inviteeId}`);
              return inviteError ? Promise.reject(inviteError) : Promise.resolve();
            },
          }),
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.callFake((commands: unknown[], extras?: { state?: unknown }) => {
      navigations.push({ commands, state: extras?.state });
      return Promise.resolve(true);
    });

    fixture = TestBed.createComponent(NewExperienceComponent);
    fixture.detectChanges();
  }

  describe('the date summary line', () => {
    beforeEach(async () => {
      friends = [];
      await render();
    });

    it('says nothing until a start date exists', () => {
      expect(text()).not.toContain('day');
    });

    it('names the silent one-day interpretation of a blank end date', () => {
      // The form submits `endDate || startDate`; before this line the only
      // place that interpretation existed was the submit handler.
      type('startDate', '2026-08-10');
      expect(text()).toContain("One-day trip · Aug 10 — add an end date if it's longer.");
    });

    it('counts the days once both dates are in, and follows edits live', () => {
      type('startDate', '2026-08-10');
      type('endDate', '2026-08-14');
      expect(text()).toContain('5 days · Aug 10 – 14');

      type('endDate', '2026-08-16');
      expect(text()).toContain('7 days · Aug 10 – 16');
    });

    it('yields to the validator for an inverted range', () => {
      // Two messages about the same two fields would compete; the rose error
      // owns that state.
      type('startDate', '2026-08-10');
      type('endDate', '2026-08-01');
      expect(text()).not.toContain('days ·');
    });
  });

  describe('the pin confirmation line', () => {
    beforeEach(async () => {
      friends = [];
      await render();
    });

    it('appears on a pick and withdraws on the next keystroke', async () => {
      jasmine.clock().install();
      try {
        suggestions = [{ label: 'Lake Tahoe, CA, United States', lat: 39.09, lng: -120.03 }];
        type('location', 'Lake Tahoe');
        jasmine.clock().tick(301);
        await fixture.whenStable();
        fixture.detectChanges();

        const option = fixture.nativeElement.querySelector('[role="option"] button') as HTMLButtonElement;
        option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        fixture.detectChanges();

        expect(text()).toContain('Pinned to the map');

        // Any edit makes the coordinates a lie about the text, so the
        // autocomplete withdraws them — and the line must go with them.
        type('location', 'Lake Tahoe but elsewhere');
        expect(text()).not.toContain('Pinned to the map');
      } finally {
        jasmine.clock().uninstall();
      }
    });
  });

  describe('inviting friends while creating', () => {
    beforeEach(async () => {
      friends = [ADA, GRACE];
      await render();
      type('name', 'Tahoe Trip 2026');
      type('startDate', '2026-08-10');
    });

    it('renders a chip per friend, none selected', () => {
      expect(chip('Ada Lovelace')?.getAttribute('aria-pressed')).toBe('false');
      expect(chip('Grace Hopper')?.getAttribute('aria-pressed')).toBe('false');
    });

    it('invites exactly the toggled friends, after the trip exists', async () => {
      chip('Ada Lovelace')!.click();
      fixture.detectChanges();
      expect(chip('Ada Lovelace')?.getAttribute('aria-pressed')).toBe('true');

      await submit();

      // Order matters: an invite needs the experience id, so 'create' must
      // come first — and Grace, never toggled, must not be asked.
      expect(calls).toEqual(['create', 'invite:exp-new:ada']);
      expect(navigations.length).toBe(1);
    });

    it('toggling twice deselects', async () => {
      chip('Ada Lovelace')!.click();
      chip('Ada Lovelace')!.click();
      fixture.detectChanges();

      await submit();
      expect(calls).toEqual(['create']);
    });

    it('opens the invite modal on arrival ONLY when nobody was invited', async () => {
      // With no in-app invites sent, the share link is the only way to bring
      // the group, so the trip page is told to open the modal that holds it.
      await submit();
      expect(navigations[0].state).toEqual({ openInvite: true });
    });

    it('lands normally when friends were invited', async () => {
      chip('Ada Lovelace')!.click();
      await submit();
      expect(navigations[0].state).toBeUndefined();
    });

    it('replaces the form instead of navigating when an invitation fails', async () => {
      // The trip exists, so the one thing that must not survive this state is
      // a still-pressable Create button — and navigating silently would leave
      // the user believing a friend was asked who was not.
      inviteError = new Error('network down');
      chip('Ada Lovelace')!.click();
      await submit();

      expect(navigations).toEqual([]);
      expect(fixture.nativeElement.querySelector('form')).toBeNull();
      expect(text()).toContain("Trip created, but 1 invitation couldn't be sent");

      const goToTrip = fixture.nativeElement.querySelector('a[href="/experiences/exp-new"]');
      expect(goToTrip).withContext('the way forward is a link to the trip').toBeTruthy();
    });
  });

  describe('without friends on trippy', () => {
    it('shows no invite section at all', async () => {
      // The share link on the trip page is the real invite path for someone
      // with no friends on the app; an "add friends" detour here would invite
      // abandoning the half-typed form.
      friends = [];
      await render();
      expect(text()).not.toContain("Who's coming?");
      expect(fixture.nativeElement.querySelector('button[aria-pressed]')).toBeNull();
    });
  });
});
