import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { describeWriteError } from '../core/supabase-error';
import { ExperienceService } from '../dashboard/experience.service';
import { dateRangeValidator } from './date-range-validator';
import { LocationAutocompleteComponent } from '../shared/location-autocomplete.component';
import { Coordinates, GeocodingService } from '../map/geocoding.service';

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

  /**
   * Coordinates of the picked location suggestion, or null while the location
   * is free text. The autocomplete re-nulls this on any keystroke after a
   * pick, so whatever is here at submit time genuinely describes the text.
   */
  protected pickedCoords: Coordinates | null = null;

  protected readonly form = this.fb.nonNullable.group(
    {
      name: ['', Validators.required],
      location: [''],
      startDate: ['', Validators.required],
      endDate: [''],
    },
    { validators: dateRangeValidator },
  );

  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);

  async submit() {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }

    const { name, location, startDate, endDate } = this.form.getRawValue();

    this.submitting.set(true);
    this.error.set(null);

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

      // A picked suggestion carries exact coordinates, so the map can pin the
      // real place immediately instead of geocoding the text later (and
      // possibly landing on a same-named town elsewhere). Best-effort ON
      // PURPOSE: coordinates are an enhancement, and a trip that created
      // successfully must never fail over them — free-typed locations fall
      // back to the map's geocode-on-view exactly as before.
      if (this.pickedCoords && location.trim()) {
        try {
          await this.geocodingService.persistCoordinates(experience.id, this.pickedCoords.lat, this.pickedCoords.lng);
          this.experienceService.updateExperienceCoordinates(experience.id, this.pickedCoords.lat, this.pickedCoords.lng);
        } catch {
          // The map will geocode the location text on first view instead.
        }
      }

      this.router.navigate(['/experiences', experience.id]);
    } catch (err) {
      this.error.set(describeWriteError(err, "Couldn't create that experience. Try again."));
      this.submitting.set(false);
    }
    // No `finally`: on success the component is navigating away, and clearing
    // the flag would re-enable the button for the frame before it unmounts.
  }
}
