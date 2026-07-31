import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { Experience, ExperienceMember, colorForId, formatDateRange, initialsForName } from './experience';

export interface NewExperienceInput {
  name: string;
  location: string;
  startDate: string;
  endDate: string;
}

interface ExperienceRow {
  id: string;
  name: string;
  location: string | null;
  start_date: string | null;
  end_date: string | null;
  cover_photo_url: string | null;
  created_by: string;
  experience_members: {
    user_id: string;
    role: string;
    profiles: { id: string; display_name: string; avatar_url: string | null } | null;
  }[];
}

const EXPERIENCE_SELECT = `
  id, name, location, start_date, end_date, cover_photo_url, created_by,
  experience_members ( user_id, role, profiles ( id, display_name, avatar_url ) )
`;

function toExperience(row: ExperienceRow): Experience {
  const members: ExperienceMember[] = row.experience_members
    .map((m) => m.profiles)
    .filter((p): p is { id: string; display_name: string; avatar_url: string | null } => !!p)
    .map((p) => ({ id: p.id, initials: initialsForName(p.display_name), color: colorForId(p.id) }));

  const startDate = row.start_date ?? '';
  const endDate = row.end_date ?? startDate;

  return {
    id: row.id,
    name: row.name,
    location: row.location ?? '',
    dateRange: startDate ? formatDateRange(startDate, endDate) : '',
    startDate,
    endDate,
    coverPhotoUrl: row.cover_photo_url ?? `https://picsum.photos/seed/${row.id}/600/450`,
    photoCount: 0,
    members,
    balance: { status: 'settled' },
    createdBy: row.created_by,
  };
}

@Injectable({ providedIn: 'root' })
export class ExperienceService {
  private readonly supabase = inject(SupabaseService);

  private readonly _experiences = signal<Experience[]>([]);
  readonly experiences = this._experiences.asReadonly();

  constructor() {
    this.load();
  }

  async load(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('experiences')
      .select(EXPERIENCE_SELECT)
      .order('created_at', { ascending: false });

    if (error || !data) {
      return;
    }

    this._experiences.set((data as unknown as ExperienceRow[]).map(toExperience));
  }

  getById(id: string): Experience | undefined {
    return this._experiences().find((experience) => experience.id === id);
  }

  async addExperience(input: NewExperienceInput): Promise<Experience> {
    const { data: userData } = await this.supabase.client.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      throw new Error('Not signed in');
    }

    const { data: inserted, error: insertError } = await this.supabase.client
      .from('experiences')
      .insert({
        name: input.name,
        location: input.location || null,
        start_date: input.startDate,
        end_date: input.endDate,
        created_by: userId,
      })
      .select('id')
      .single();

    if (insertError || !inserted) {
      throw insertError ?? new Error('Failed to create experience');
    }

    // Re-fetch rather than trusting the insert's own RETURNING: the
    // on_experience_created trigger that adds the creator to
    // experience_members runs after RETURNING is evaluated, so the row
    // returned by the insert itself would have an empty member list.
    const { data, error } = await this.supabase.client
      .from('experiences')
      .select(EXPERIENCE_SELECT)
      .eq('id', inserted.id)
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to load created experience');
    }

    const experience = toExperience(data as unknown as ExperienceRow);
    this._experiences.update((experiences) => [experience, ...experiences]);
    return experience;
  }

  async deleteExperience(id: string): Promise<void> {
    const { error } = await this.supabase.client.from('experiences').delete().eq('id', id);

    if (error) {
      throw error;
    }

    this._experiences.update((experiences) => experiences.filter((experience) => experience.id !== id));
  }
}
