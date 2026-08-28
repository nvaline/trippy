import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { describeWriteError } from '../../core/supabase-error';
import { ExperienceService } from '../../dashboard/experience.service';
import { describeTripLength } from '../../dashboard/experience';
import { dateRangeValidator } from '../shared/date-range-validator';
import { THUMBNAIL, downscaleImage } from '../shared/image-downscale';
import { LocationAutocompleteComponent } from '../../shared/location-autocomplete.component';
import { Coordinates, GeocodingService } from '../../map/geocoding.service';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from '../shell/member-invites.service';

/** The timeline's own photo ceiling, mirrored so the cover refuses at the same size. */
const MAX_COVER_BYTES = 15 * 1024 * 1024;

/**
 * A Blob as a `data:` URL. `FileReader` rather than `URL.createObjectURL` for
 * the CSP reason on `coverPreview` below.
 */
function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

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

  // ---- cover photo ---------------------------------------------------------
  //
  // A cover is a row in `media` (F-086: `cover_media_id` references it, and
  // `set_experience_cover` refuses media belonging to another trip), so a cover
  // chosen here is uploaded into the new trip and IS one of its photos — it
  // appears on the timeline like any other. There is no "cover-only" image
  // without a schema change, and inventing one would mean a second storage path
  // that the sweeper, the storage meter and the delete cascade all know nothing
  // about.
  //
  // Everything about it happens AFTER the insert, because a media row needs an
  // experience id. So it cannot be part of the create transaction, and a
  // failure has to be reported rather than rolled back.

  private readonly coverInput = viewChild<ElementRef<HTMLInputElement>>('coverInput');

  /** The original file, uploaded at submit. Null when no cover was chosen. */
  protected readonly coverFile = signal<File | null>(null);

  /**
   * A `data:` URL for the preview, not an object URL.
   *
   * `img-src` in the production CSP allows `self`, `data:` and the two Supabase
   * origins — **not `blob:`** (only `media-src` carries that, for the video
   * poster). `ng serve` sends no CSP at all, so an object URL would preview
   * perfectly here and be blocked in production, which is the failure mode
   * `verify:deploy` exists for. A data URL needs no CSP change.
   */
  protected readonly coverPreview = signal<string | null>(null);
  protected readonly coverError = signal<string | null>(null);

  /**
   * Chosen at pick time rather than at submit: decoding the file is how we
   * learn the browser can read it at all, so an HEIC this browser cannot open
   * is refused while the user is still standing at the picker — the video
   * poster's gate (F-147/F-140), applied to the one image on this screen.
   */
  protected async onCoverSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) {
      return;
    }

    this.coverError.set(null);

    if (!file.type.startsWith('image/')) {
      this.coverError.set('Choose an image for the cover.');
      return;
    }
    if (file.size > MAX_COVER_BYTES) {
      this.coverError.set('That image is over 15MB. Choose a smaller one.');
      return;
    }

    const preview = await downscaleImage(file, THUMBNAIL);
    if (preview.kind !== 'encoded') {
      this.coverError.set("This browser can't open that image. Try a JPEG or PNG.");
      return;
    }

    this.coverFile.set(file);
    this.coverPreview.set(await blobToDataUrl(preview.blob));
  }

  protected chooseCover(): void {
    this.coverInput()?.nativeElement.click();
  }

  protected removeCover(): void {
    this.coverFile.set(null);
    this.coverPreview.set(null);
    this.coverError.set(null);
  }

  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  /**
   * Set when the trip was created but something after the insert did not land.
   * The form is replaced by a panel with a "Go to trip" button, because the one
   * thing that must not exist in this state is a still-pressable Create button
   * over a trip that already exists — and navigating silently past a failed
   * invite would leave the user believing friends were asked who were not
   * (F-287's class: a screen contradicting what actually happened).
   *
   * The cover joins it rather than getting a panel of its own: both are
   * best-effort work after the insert, and two competing "here is what went
   * wrong" surfaces on one screen is F-240's shape.
   */
  protected readonly createdWithProblems = signal<{ id: string; failedInvites: number; coverFailed: boolean } | null>(
    null,
  );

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

    // No storage-cap pre-check, unlike TimelinePhotoStore.uploadPhotos: this
    // trip is seconds old and holds nothing, so `experience_storage_bytes`
    // would spend a round trip to be told zero.
    const cover = this.coverFile();
    const coverFailed = cover ? !(await this.experienceService.setCoverFromFile(experienceId, cover)) : false;

    // The creator is a member the moment the insert lands (the
    // handle_new_experience trigger), so these pass the members-can-invite
    // policy immediately; friendship is guaranteed by having picked from the
    // friends list, and the unique constraint cannot fire on a fresh trip. So
    // a rejection here is effectively "the network went away mid-flow".
    const selected = [...this.selectedFriendIds()];
    let failedInvites = 0;
    if (selected.length > 0) {
      const results = await Promise.allSettled(
        selected.map((id) => this.memberInvitesService.invite(experienceId, id)),
      );
      failedInvites = results.filter((r) => r.status === 'rejected').length;
    }

    if (failedInvites > 0 || coverFailed) {
      this.createdWithProblems.set({ id: experienceId, failedInvites, coverFailed });
      return;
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
