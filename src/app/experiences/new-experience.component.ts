import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { describeWriteError } from '../core/supabase-error';
import { ExperienceService } from '../dashboard/experience.service';
import { describeTripLength } from '../dashboard/experience';
import { dateRangeValidator } from './date-range-validator';
import { LocationAutocompleteComponent } from '../shared/location-autocomplete.component';
import { Coordinates, GeocodingService } from '../map/geocoding.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from './member-invites.service';

@Component({
  selector: 'app-new-experience',
  templateUrl: './new-experience.component.html',
  imports: [ReactiveFormsModule, RouterLink, LocationAutocompleteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewExperienceComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly geocodingService = inject(GeocodingService);
  private readonly memberInvitesService = inject(MemberInvitesService);
  protected readonly friendsService = inject(FriendsService);

  /**
   * Coordinates of the picked location suggestion, or null while the location
   * is free text. The autocomplete re-nulls this on any keystroke after a
   * pick, so whatever is here at submit time genuinely describes the text —
   * and it is a signal rather than a field because the template renders the
   * "pinned" confirmation off it, which must appear and disappear live.
   */
  protected readonly pickedCoords = signal<Coordinates | null>(null);

  protected readonly form = this.fb.nonNullable.group(
    {
      name: ['', Validators.required],
      location: [''],
      startDate: ['', Validators.required],
      endDate: [''],
    },
    { validators: dateRangeValidator },
  );

  private readonly formValue = toSignal(this.form.valueChanges, {
    initialValue: this.form.getRawValue(),
  });

  /**
   * What the chosen dates mean, said before submit: a blank end date silently
   * becomes a one-day trip (`endDate || startDate` below), and this line is
   * that interpretation made visible instead of discovered on the trip page.
   */
  protected readonly tripLength = computed(() => {
    const { startDate, endDate } = this.formValue();
    return describeTripLength(startDate ?? '', endDate ?? '');
  });

  /**
   * Friends toggled into "who's coming". Not form controls — the form's fields
   * describe the trip, and this describes who gets asked once it exists.
   * Invites can only be sent AFTER the insert (they need the experience id),
   * which is why submit() sends them rather than the chips doing anything.
   */
  protected readonly selectedFriendIds = signal<ReadonlySet<string>>(new Set());

  protected toggleFriend(id: string): void {
    this.selectedFriendIds.update((ids) => {
      const next = new Set(ids);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  /**
   * Set when the trip was created but some invitations failed to send. The
   * form is replaced by a panel with a "Go to trip" button, because the one
   * thing that must not exist in this state is a still-pressable Create button
   * over a trip that already exists — and navigating silently past a failed
   * invite would leave the user believing friends were asked who were not
   * (F-287's class: a screen contradicting what actually happened).
   */
  protected readonly createdWithInviteFailures = signal<{ id: string; failed: number } | null>(null);

  constructor() {
    // Gated re-read on page entry, same as the friends page itself: the chips
    // render whoever the root service holds, and a friend accepted since the
    // last load should be invitable here.
    this.friendsService.refresh();
  }

  async submit() {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }

    const { name, location, startDate, endDate } = this.form.getRawValue();

    this.submitting.set(true);
    this.error.set(null);

    let experienceId: string;
    try {
      // Previously uncaught: addExperience throws, and nothing here handled it,
      // so a rejected insert left the form sitting there with no message and a
      // still-clickable button.
      const experience = await this.experienceService.addExperience({
        name,
        location,
        startDate,
        endDate: endDate || startDate,
      });
      experienceId = experience.id;

      // A picked suggestion carries exact coordinates, so the map can pin the
      // real place immediately instead of geocoding the text later (and
      // possibly landing on a same-named town elsewhere). Best-effort ON
      // PURPOSE: coordinates are an enhancement, and a trip that created
      // successfully must never fail over them — free-typed locations fall
      // back to the map's geocode-on-view exactly as before.
      const coords = this.pickedCoords();
      if (coords && location.trim()) {
        try {
          await this.geocodingService.persistCoordinates(experienceId, coords.lat, coords.lng);
          this.experienceService.updateExperienceCoordinates(experienceId, coords.lat, coords.lng);
        } catch {
          // The map will geocode the location text on first view instead.
        }
      }
    } catch (err) {
      this.error.set(describeWriteError(err, "Couldn't create that experience. Try again."));
      this.submitting.set(false);
      return;
    }

    // The creator is a member the moment the insert lands (the
    // handle_new_experience trigger), so these pass the members-can-invite
    // policy immediately; friendship is guaranteed by having picked from the
    // friends list, and the unique constraint cannot fire on a fresh trip. So
    // a rejection here is effectively "the network went away mid-flow".
    const selected = [...this.selectedFriendIds()];
    if (selected.length > 0) {
      const results = await Promise.allSettled(
        selected.map((id) => this.memberInvitesService.invite(experienceId, id)),
      );
      const failed = results.filter((r) => r.status === 'rejected').length;
      if (failed > 0) {
        this.createdWithInviteFailures.set({ id: experienceId, failed });
        return;
      }
    }

    // With nobody invited in-app, the share link is the only way to bring the
    // group — so the trip page opens its invite modal on arrival, which holds
    // the link, the share sheet, and the friend list. Someone who just sent
    // invites already did their inviting and lands normally.
    this.router.navigate(['/experiences', experienceId], {
      state: selected.length === 0 ? { openInvite: true } : undefined,
    });
    // No submitting reset: on success the component is navigating away, and
    // clearing the flag would re-enable the button for the frame before it
    // unmounts.
  }
}
