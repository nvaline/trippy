import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { ExperienceService } from '../dashboard/experience.service';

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

  protected readonly form = this.fb.nonNullable.group({
    name: ['', Validators.required],
    location: [''],
    startDate: ['', Validators.required],
    endDate: [''],
  });

  submit() {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { name, location, startDate, endDate } = this.form.getRawValue();
    const experience = this.experienceService.addExperience({
      name,
      location,
      startDate,
      endDate: endDate || startDate,
    });

    this.router.navigate(['/experiences', experience.id]);
  }
}
