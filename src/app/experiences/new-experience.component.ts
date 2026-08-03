import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { describeWriteError } from '../core/supabase-error';
import { ExperienceService } from '../dashboard/experience.service';

function dateRangeValidator(group: AbstractControl): ValidationErrors | null {
  const start = group.get('startDate')?.value;
  const end = group.get('endDate')?.value;
  return start && end && end < start ? { dateRange: true } : null;
}

@Component({
  selector: 'app-new-experience',
  templateUrl: './new-experience.component.html',
  imports: [ReactiveFormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NewExperienceComponent {
  private readonly fb = inject(FormBuilder);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);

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

      this.router.navigate(['/experiences', experience.id]);
    } catch (err) {
      this.error.set(describeWriteError(err, "Couldn't create that experience. Try again."));
      this.submitting.set(false);
    }
    // No `finally`: on success the component is navigating away, and clearing
    // the flag would re-enable the button for the frame before it unmounts.
  }
}
