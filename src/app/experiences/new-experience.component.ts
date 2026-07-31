import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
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

  async submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { name, location, startDate, endDate } = this.form.getRawValue();
    const experience = await this.experienceService.addExperience({
      name,
      location,
      startDate,
      endDate: endDate || startDate,
    });

    this.router.navigate(['/experiences', experience.id]);
  }
}
