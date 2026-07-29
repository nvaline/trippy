import { Injectable, signal } from '@angular/core';
import { Experience, MOCK_EXPERIENCES, formatDateRange } from './experience';

export interface NewExperienceInput {
  name: string;
  location: string;
  startDate: string;
  endDate: string;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

@Injectable({ providedIn: 'root' })
export class ExperienceService {
  private readonly _experiences = signal<Experience[]>(MOCK_EXPERIENCES);
  readonly experiences = this._experiences.asReadonly();

  getById(id: string): Experience | undefined {
    return this._experiences().find((experience) => experience.id === id);
  }

  addExperience(input: NewExperienceInput): Experience {
    const experience: Experience = {
      id: `${slugify(input.name)}-${Date.now()}`,
      name: input.name,
      location: input.location,
      dateRange: formatDateRange(input.startDate, input.endDate),
      startDate: input.startDate,
      endDate: input.endDate,
      coverPhotoUrl: `https://picsum.photos/seed/${slugify(input.name)}/600/450`,
      photoCount: 0,
      members: [{ initials: 'NV', color: 'bg-indigo-500' }],
      balance: { status: 'settled' },
    };

    this._experiences.update((experiences) => [experience, ...experiences]);
    return experience;
  }
}
