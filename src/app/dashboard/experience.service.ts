import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { Experience, ExperienceMember, colorForId, formatDateRange, initialsForName, sortByStartDate } from './experience';

/**
 * How long a freshly minted invite link stays valid. Invite links were
 * previously immortal — expires_at was nullable and nothing ever set it — so
 * anyone who ever saw a link (a forwarded message, a screenshot, a former
 * member) could join at any point in the future, with no way to stop them.
 */
const INVITE_LIFETIME_DAYS = 7;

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
  latitude: number | null;
  longitude: number | null;
  start_date: string | null;
  end_date: string | null;
  cover_photo_url: string | null;
  created_by: string;
  experience_members: {
    user_id: string;
    role: string;
    profiles: { id: string; display_name: string; avatar_url: string | null } | null;
  }[];
  media: { count: number }[];
}

const EXPERIENCE_SELECT = `
  id, name, location, latitude, longitude, start_date, end_date, cover_photo_url, created_by,
  experience_members ( user_id, role, profiles ( id, display_name, avatar_url ) ),
  media ( count )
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
    photoCount: row.media?.[0]?.count ?? 0,
    members,
    balance: { status: 'settled' },
    createdBy: row.created_by,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

@Injectable({ providedIn: 'root' })
export class ExperienceService {
  private readonly supabase = inject(SupabaseService);

  private readonly _experiences = signal<Experience[]>([]);
  readonly experiences = this._experiences.asReadonly();

  private readonly _loadFailed = signal(false);
  /** True when the initial fetch errored, so callers can tell "nothing here" apart from "couldn't ask." */
  readonly loadFailed = this._loadFailed.asReadonly();

  /**
   * Resolves once the initial fetch has settled (successfully or not).
   * getById() is a synchronous lookup into an in-memory cache, so anything
   * that calls it during construction — the experience detail store, the
   * photo detail page — has to wait for this first. The experiencesLoaded
   * route resolver is what makes that wait happen.
   */
  readonly ready: Promise<void>;

  constructor() {
    this.ready = this.load();
  }

  async load(): Promise<void> {
    const { data, error } = await this.supabase.client
      .from('experiences')
      .select(EXPERIENCE_SELECT)
      .eq('media.media_type', 'photo')
      .order('start_date', { ascending: true });

    if (error || !data) {
      this._loadFailed.set(true);
      return;
    }

    this._loadFailed.set(false);
    this._experiences.set(sortByStartDate((data as unknown as ExperienceRow[]).map(toExperience)));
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
      .eq('media.media_type', 'photo')
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to load created experience');
    }

    const experience = toExperience(data as unknown as ExperienceRow);
    this._experiences.update((experiences) => sortByStartDate([experience, ...experiences]));
    return experience;
  }

  /** Patches local state after GeocodingService has already persisted the coordinates via RPC — no network call here. */
  updateExperienceCoordinates(id: string, latitude: number, longitude: number): void {
    this._experiences.update((experiences) =>
      experiences.map((experience) => (experience.id === id ? { ...experience, latitude, longitude } : experience)),
    );
  }

  async deleteExperience(id: string): Promise<void> {
    const { error } = await this.supabase.client.from('experiences').delete().eq('id', id);

    if (error) {
      throw error;
    }

    this._experiences.update((experiences) => experiences.filter((experience) => experience.id !== id));
  }

  async getOrCreateInviteLink(experienceId: string): Promise<string> {
    const { data: existing, error: selectError } = await this.supabase.client
      .from('experience_invites')
      .select('token')
      .eq('experience_id', experienceId)
      // Only ever reuse a token with a live expiry. A null expires_at (rows
      // minted before invites had a lifetime) deliberately doesn't match, so
      // an immortal leftover is replaced rather than handed out again.
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (selectError) {
      throw selectError;
    }

    let token = existing?.token;

    if (!token) {
      const { data: userData } = await this.supabase.client.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) {
        throw new Error('Not signed in');
      }

      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + INVITE_LIFETIME_DAYS);

      const { data: inserted, error: insertError } = await this.supabase.client
        .from('experience_invites')
        .insert({ experience_id: experienceId, created_by: userId, expires_at: expiresAt.toISOString() })
        .select('token')
        .single();

      if (insertError || !inserted) {
        throw insertError ?? new Error('Failed to create invite link');
      }

      token = inserted.token;
    }

    return `${location.origin}/join/${token}`;
  }

  /**
   * Invalidates every invite link for an experience. Deleting rather than
   * expiring, so join_experience_by_token's lookup misses outright; the next
   * call to getOrCreateInviteLink mints a fresh token.
   */
  async revokeInviteLinks(experienceId: string): Promise<void> {
    const { error } = await this.supabase.client
      .from('experience_invites')
      .delete()
      .eq('experience_id', experienceId);

    if (error) {
      throw error;
    }
  }

  async joinByToken(token: string): Promise<Experience> {
    const { data: experienceId, error: rpcError } = await this.supabase.client.rpc('join_experience_by_token', {
      p_token: token,
    });

    if (rpcError || !experienceId) {
      throw rpcError ?? new Error('Invalid or expired invite');
    }

    // Same insert/mutate-then-separate-re-fetch pattern as addExperience():
    // the RPC only returns an id, and the new member needs the full
    // members-embedded row to render the experience detail page.
    const { data, error } = await this.supabase.client
      .from('experiences')
      .select(EXPERIENCE_SELECT)
      .eq('id', experienceId as string)
      .eq('media.media_type', 'photo')
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to load joined experience');
    }

    const experience = toExperience(data as unknown as ExperienceRow);
    this._experiences.update((experiences) =>
      sortByStartDate([experience, ...experiences.filter((e) => e.id !== experience.id)]),
    );
    return experience;
  }
}
