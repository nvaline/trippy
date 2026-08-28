import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { clearOnUserChange } from '../core/user-scoped';
import { RefreshGate } from '../experiences/shared/refresh-gate';
import { SignedUrlCache } from '../experiences/shared/signed-url-cache';
import { uploadPhotoObjects } from '../experiences/timeline/photo-upload';
import {
  Experience,
  ExperienceMember,
  colorForId,
  formatDateRange,
  initialsForName,
  presentableName,
  sortByStartDate,
} from './experience';
import { toMemberRole } from '../core/db-enums';

/** Supabase Storage caps how many objects one remove() call may name. */
const MEDIA_DELETE_CHUNK = 100;

/** Supabase's stand-in object for an otherwise-empty folder. Not a real file. */
const EMPTY_FOLDER_PLACEHOLDER = '.emptyFolderPlaceholder';

/**
 * Thrown when an experience's photo files could not all be removed, so the
 * experience itself was deliberately left in place.
 *
 * Distinct from a generic failure because the consequence differs: the
 * experience and everything else about it are untouched and retrying is safe.
 * Note this does not promise that *no* file was removed — remove() deletes what
 * it can before any problem surfaces — only that nothing beyond the photos was.
 */
export class ExperienceMediaDeleteError extends Error {
  constructor() {
    super('Could not delete this experience because some of its photos could not be removed.');
    this.name = 'ExperienceMediaDeleteError';
  }
}

/** An invite link and the moment it stops working. */
export interface InviteLink {
  url: string;
  expiresAt: Date;
}

export interface NewExperienceInput {
  name: string;
  location: string;
  startDate: string;
  endDate: string;
}

/**
 * What an edit may change — deliberately not `NewExperienceInput`.
 *
 * The name is absent because an experience cannot be renamed after creation
 * (decided 2026-08-05): it is the shared reference point every member already
 * has, in the chat they have read and the invite they accepted. Modelling this
 * as its own type rather than reusing the create input means the omission is
 * visible at every call site instead of being a field the service quietly
 * ignores — the same reasoning that removed `p_name` from the RPC rather than
 * leaving it accepted-and-discarded.
 */
export interface EditExperienceInput {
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
  cover_media_id: string | null;
  /** The joined cover row, or null when cover_media_id is null. */
  cover: { storage_path: string; thumb_path: string | null } | null;
  created_by: string;
  experience_members: {
    user_id: string;
    role: string;
    profiles: { id: string; display_name: string; avatar_url: string | null } | null;
  }[];
  media: { count: number }[];
}

/**
 * Note `media!media_experience_id_fkey` rather than plain `media`.
 *
 * Adding `experiences.cover_media_id` (F-086) created a SECOND foreign key
 * between these two tables, and PostgREST resolves an unqualified embed by
 * inference: with two candidates it stopped meaning "the photos in this
 * experience" (to-many, via media.experience_id) and started meaning "the one
 * photo this experience's cover points at" (to-one, via cover_media_id).
 *
 * `media ( count )` therefore kept parsing and quietly changed meaning — the
 * dashboard's photo count would have become 1 or null. The generated types
 * caught it as `{ count: number } | null` where the code expected an array;
 * nothing else would have. Name the constraint whenever two tables reference
 * each other in both directions.
 */
const EXPERIENCE_SELECT = `
  id, name, location, latitude, longitude, start_date, end_date, cover_photo_url, cover_media_id, created_by,
  cover:media!experiences_cover_media_id_fkey ( storage_path, thumb_path ),
  experience_members ( user_id, role, profiles ( id, display_name, avatar_url ) ),
  media!media_experience_id_fkey ( count )
`;

function toExperience(row: ExperienceRow): Experience {
  const members: ExperienceMember[] = row.experience_members
    .filter((m): m is typeof m & { profiles: NonNullable<typeof m.profiles> } => !!m.profiles)
    .map((m) => {
      // Presentable first, then initials from it, so a member whose
      // display_name is an address reads as "ada"/"AD" rather than
      // "ada@example.com"/"AD" (F-228, narrowing F-124).
      const displayName = presentableName(m.profiles.display_name);
      return {
        id: m.profiles.id,
        displayName,
        initials: initialsForName(displayName),
        color: colorForId(m.profiles.id),
        // `role` was already being SELECTed and thrown away one line later —
        // the same shape as F-228, where display_name was fetched and dropped
        // and every surface rendered humans as two-letter codes. The members
        // sheet needs it to mark the owner and to decide who may be removed.
        role: toMemberRole(m.role),
      };
    });

  const startDate = row.start_date ?? '';
  const endDate = row.end_date ?? startDate;

  return {
    id: row.id,
    name: row.name,
    location: row.location ?? '',
    dateRange: startDate ? formatDateRange(startDate, endDate) : '',
    startDate,
    endDate,
    // The PATH, not a URL: signing happens in load() so every cover on a
    // dashboard is one request, and so a URL that expires in an hour (F-189)
    // is never the thing stored.
    coverPath: row.cover?.thumb_path ?? row.cover?.storage_path ?? null,
    coverUrl: null,
    photoCount: row.media?.[0]?.count ?? 0,
    members,
    createdBy: row.created_by,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

@Injectable({ providedIn: 'root' })
export class ExperienceService {
  private readonly supabase = inject(SupabaseService);
  private readonly signedUrls = inject(SignedUrlCache);

  private readonly _experiences = signal<Experience[]>([]);
  readonly experiences = this._experiences.asReadonly();

  private readonly _loadFailed = signal(false);
  /** True when the initial fetch errored, so callers can tell "nothing here" apart from "couldn't ask." */
  readonly loadFailed = this._loadFailed.asReadonly();

  private readonly _loading = signal(false);
  /**
   * True while a fetch is in flight. Lets a list page distinguish "still
   * asking" from "asked, got nothing" — without it the dashboard renders its
   * empty state during every cold load, before any data has arrived.
   */
  readonly loading = this._loading.asReadonly();

  /**
   * Resolves once the initial fetch has settled (successfully or not).
   * getById() is a synchronous lookup into an in-memory cache, so anything
   * that calls it during construction — the experience detail store, the
   * photo detail page — has to wait for this first. The experiencesLoaded
   * route resolver is what makes that wait happen.
   */
  private _ready: Promise<void>;

  /**
   * Resolves once the fetch for the *current* user has settled.
   *
   * Reassignable, not a constructor-once promise: when the signed-in user
   * changes, the resolver awaiting this must wait for the new user's data, not
   * for a promise that resolved against the previous one. That is the same
   * defect `AuthService.ready` carried in F-132, which is what made a stale
   * profile look like a live one — worth avoiding a second time rather than
   * rediscovering.
   */
  get ready(): Promise<void> {
    return this._ready;
  }

  /**
   * The other half of F-113, missed for as long as that finding has been closed.
   *
   * `load()` ran once per signed-in user and then only for whoever *caused* a
   * roster change — `removeMember`, `setMemberRole` and `transferOwnership` each
   * re-read at the end. So another member's join, leave, removal or promotion
   * never reached this client until a full page reload (F-285). F-113 gave six
   * datasets a gate and skipped this one, which is the only one that is purely
   * about *other people* and therefore the only one a single client can never
   * keep current by itself.
   *
   * The roster is not a cosmetic list: it feeds the expense participant
   * checkboxes and the even-split math, both itinerary invite pickers, the
   * shopping assignee dropdown, and every capability flag (`canManageRoles`,
   * `canRemoveOthers`, `canLeave`, `isOrganiser`). Stale, it excludes a real
   * member from an expense and prints "(no longer a member)" beside their live
   * debt.
   */
  private readonly refreshGate = new RefreshGate(() => void this.load());

  /**
   * The loud/quiet contract (the expenses store's, applied here the same day):
   * the loading flag means "fetching with nothing trustworthy to show", not
   * "fetching" — a re-read keeps the rows already on screen and swaps them in
   * one pass. Loud only for the first-ever load, or after a failed one.
   */
  private everLoaded = false;
  /**
   * Dedupe for concurrent load() calls. This used to be `_loading`'s second
   * job — but quiet re-reads leave `_loading` false, so the double-fetch
   * guard needs its own flag or it stops guarding.
   */
  private inFlight = false;

  constructor() {
    this._ready = this.load();

    clearOnUserChange((userId) => {
      this._experiences.set([]);
      this._loadFailed.set(false);
      // The next user's first load is a FIRST load: quiet here would render
      // the previous account's rows for the length of the fetch (F-153).
      this.everLoaded = false;
      // A signed-out cache has nothing to fetch, and asking would 401 — which
      // AuthService now turns into a redirect. Resolve immediately instead so
      // anything awaiting `ready` is not left hanging on the way out.
      this._ready = userId ? this.load() : Promise.resolve();
    });
  }

  /**
   * Re-read the caller's experiences, roster included. Called on entry to the
   * dashboard and the experience page, and when that page's window becomes
   * visible again — the same two triggers the five experience-scoped stores
   * already use. Gated, so navigating back and forth is not a fetch storm.
   */
  refresh(): void {
    this.refreshGate.run();
  }

  /**
   * Fetches the signed-in user's experiences. Safe to call again — a "Try
   * again" button after a failed load is the only recovery there is, since
   * `ready` resolves whether the first attempt succeeded or not and every later
   * navigation would otherwise resolve instantly against an empty cache.
   */
  async load(): Promise<void> {
    // A double-click shouldn't start a second fetch racing the first.
    if (this.inFlight) {
      return;
    }
    this.inFlight = true;

    if (!this.everLoaded || this._loadFailed()) {
      this._loading.set(true);
    }

    try {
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
      this._experiences.set(sortByStartDate(await this.withSignedCovers(data.map(toExperience))));
    } finally {
      this.inFlight = false;
      this._loading.set(false);
      this.everLoaded = true;
      // Marked here rather than in the constructor so that every path which
      // loads closes the window behind it — construction, a user change, and
      // the four external callers alike. Otherwise the refresh fired on page
      // entry milliseconds later re-fetches what just arrived.
      this.refreshGate.markLoaded();
    }
  }

  /**
   * Signs every chosen cover in ONE request, then hands the list back.
   *
   * One batch rather than one per card: SignedUrlCache.signAll exists for
   * exactly this, and it memoises by path, so a dashboard refresh reuses the
   * URLs it already holds and the `<img>` src stays byte-identical (F-165).
   *
   * A cover that cannot be signed falls back to the generated gradient rather
   * than a broken image — the same shape as a trip that never had one.
   */
  private async withSignedCovers(experiences: Experience[]): Promise<Experience[]> {
    const paths = experiences.map((experience) => experience.coverPath).filter((path): path is string => !!path);
    if (paths.length === 0) {
      return experiences;
    }

    const signed = await this.signedUrls.signAll(paths);
    if (!signed) {
      return experiences;
    }

    const byPath = new Map(paths.map((path, i) => [path, signed[i]]));
    return experiences.map((experience) => ({
      ...experience,
      coverUrl: experience.coverPath ? byPath.get(experience.coverPath) ?? null : null,
    }));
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

    const experience = toExperience(data);
    this._experiences.update((experiences) => sortByStartDate([experience, ...experiences]));
    return experience;
  }

  /**
   * Edits an experience's location and dates (F-142). The name is not
   * editable — see EditExperienceInput.
   *
   * Goes through the update_experience RPC rather than a plain update: there
   * is deliberately no UPDATE policy on the table, because a row-level policy
   * would grant every column including created_by. The function whitelists the
   * three editable ones.
   *
   * Re-fetches rather than patching those fields locally, for the same reason
   * addExperience does: the RPC returns nothing, and the server may have
   * changed more than was sent — it clears latitude/longitude when the
   * location text changes, and a locally-patched row would keep showing the
   * old coordinates on the map.
   */
  async updateExperience(id: string, input: EditExperienceInput): Promise<Experience> {
    const { error: rpcError } = await this.supabase.client.rpc('update_experience', {
      p_experience_id: id,
      p_location: input.location,
      p_start_date: input.startDate,
      p_end_date: input.endDate,
    });

    if (rpcError) {
      throw rpcError;
    }

    const { data, error } = await this.supabase.client
      .from('experiences')
      .select(EXPERIENCE_SELECT)
      .eq('id', id)
      .eq('media.media_type', 'photo')
      .single();

    if (error || !data) {
      throw error ?? new Error('Failed to load the updated experience');
    }

    const experience = toExperience(data);
    this._experiences.update((experiences) =>
      // Re-sorted, not replaced in place: start_date is editable and the list
      // is ordered by it, so an edited experience can belong somewhere else.
      sortByStartDate(experiences.map((e) => (e.id === id ? experience : e))),
    );
    return experience;
  }

  /** Patches local state after GeocodingService has already persisted the coordinates via RPC — no network call here. */
  updateExperienceCoordinates(id: string, latitude: number, longitude: number): void {
    this._experiences.update((experiences) =>
      experiences.map((experience) => (experience.id === id ? { ...experience, latitude, longitude } : experience)),
    );
  }

  /**
   * Uploads a file into an experience and makes it that trip's cover. Reports
   * success rather than throwing.
   *
   * A cover is a row in `media` — `cover_media_id` references it, and
   * `set_experience_cover` refuses media belonging to another trip (F-086) — so
   * a cover chosen while creating a trip **is** one of its photos and appears on
   * the timeline like any other. There is no cover-only image without a schema
   * change, and inventing one would mean a second storage path that the sweeper,
   * the storage meter and the delete cascade all know nothing about.
   *
   * It lives here rather than on the create form for a testing reason worth
   * keeping: the form would otherwise have to inject `SupabaseService`, and a
   * real Supabase client's timers make every `whenStable()` in that component's
   * suites time out — measured, as a hung runner rather than a failure. Every
   * suite that mounts the form already stubs this service.
   *
   * Three steps that must all land, in a forced order: the objects have to exist
   * before a row can name them, and the row before the RPC will accept its id.
   * A half-finished attempt leaves an orphaned object, which the daily storage
   * sweep collects (F-266) — the same tolerance `uploadPhotos` was given, and
   * the reason that sweeper exists.
   */
  async setCoverFromFile(experienceId: string, file: File): Promise<boolean> {
    const { data: userData } = await this.supabase.client.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) {
      return false;
    }

    const uploaded = await uploadPhotoObjects(this.supabase.client, file, experienceId);
    if (uploaded.kind !== 'prepared') {
      return false;
    }

    const { data: inserted, error: insertError } = await this.supabase.client
      .from('media')
      .insert({
        experience_id: experienceId,
        uploaded_by: userId,
        storage_path: uploaded.storagePath,
        thumb_path: uploaded.thumbPath,
        media_type: 'photo',
      })
      .select('id')
      .single();

    if (insertError || !inserted) {
      return false;
    }

    const { error: coverError } = await this.supabase.client.rpc('set_experience_cover', {
      p_experience_id: experienceId,
      p_media_id: inserted.id,
    });
    if (coverError) {
      // The least costly of the three failures: the photo is on the timeline,
      // and the cover can be set from it in two taps.
      return false;
    }

    // Patch the cached row the same way updateExperienceCoordinates does, so
    // the dashboard shows the cover on the way back rather than after whatever
    // refresh happens to come next. `coverUrl` stays null on purpose — signing
    // happens in load(), and inventing a URL here would put a second signing
    // path beside the one SignedUrlCache owns.
    this._experiences.update((experiences) =>
      experiences.map((experience) =>
        experience.id === experienceId
          ? { ...experience, coverPath: uploaded.thumbPath ?? uploaded.storagePath, coverUrl: null }
          : experience,
      ),
    );
    return true;
  }

  /**
   * Deletes an experience and, first, every photo file belonging to it.
   *
   * Order is load-bearing. Deleting the experiences row cascades away the media
   * rows and the experience_members rows, and both are what the storage
   * policies read: without a members row nobody can see the files, and without
   * a media row nobody can delete them. Sweeping afterwards is impossible, so
   * the sweep happens first and the row delete only proceeds if it fully
   * succeeded.
   *
   * Throws ExperienceMediaDeleteError if any file survives the sweep, leaving
   * the experience itself intact to retry. That is the deliberate trade: one
   * stubborn file blocks the delete rather than silently stranding the rest.
   */
  async deleteExperience(id: string): Promise<void> {
    await this.deleteExperienceMedia(id);

    const { error } = await this.supabase.client.from('experiences').delete().eq('id', id);

    if (error) {
      throw error;
    }

    this._experiences.update((experiences) => experiences.filter((experience) => experience.id !== id));
  }

  /**
   * Empties the experience's storage folder, driven by what is actually in it
   * rather than by the media table.
   *
   * The media rows are the obvious source of paths and the wrong one. uploadPhotos
   * writes the object first and inserts the row second, so a failure between the
   * two leaves a file no media row mentions — invisible to a media-driven sweep,
   * and enough to make the experience permanently undeletable once the folder
   * itself is checked. Listing the folder covers both, and needs no ordering
   * assumption about which of the two writes survived.
   *
   * Loops because list() pages. Each pass must remove something; if a pass
   * removes nothing while files remain, the caller can't delete them and
   * retrying would spin forever.
   */
  private async deleteExperienceMedia(experienceId: string): Promise<void> {
    for (;;) {
      const { data: entries, error: listError } = await this.supabase.client.storage
        .from('media')
        .list(experienceId, { limit: MEDIA_DELETE_CHUNK });

      if (listError) {
        throw new ExperienceMediaDeleteError();
      }

      // Supabase materialises an empty folder as a placeholder object; it isn't
      // a real file and never needs removing.
      const names = (entries ?? []).map((entry) => entry.name).filter((name) => name !== EMPTY_FOLDER_PLACEHOLDER);

      if (names.length === 0) {
        return;
      }

      const paths = names.map((name) => `${experienceId}/${name}`);
      const { data: removed, error: removeError } = await this.supabase.client.storage.from('media').remove(paths);

      // No progress with files still present means RLS is refusing them, and
      // another pass would refuse them identically.
      if (removeError || (removed?.length ?? 0) === 0) {
        throw new ExperienceMediaDeleteError();
      }

      this.signedUrls.forget(paths);
    }
  }

  /**
   * Returns the experience's live invite link and when it actually expires.
   *
   * The expiry is returned rather than assumed: a reused token may have days
   * left or hours, and the modal previously claimed a flat seven days either
   * way — telling someone a link is good for a week when it dies tomorrow.
   */
  async getOrCreateInviteLink(experienceId: string): Promise<InviteLink> {
    const { data: existing, error: selectError } = await this.supabase.client
      .from('experience_invites')
      .select('token, expires_at')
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

    // Held as a pair rather than two independent locals: token and expires_at
    // are only ever set together, and splitting them left the compiler unable
    // to prove expires_at was defined at the return — which the typed client
    // surfaced (F-152). The runtime behaviour was already correct; this makes
    // the guarantee visible.
    let invite = existing;

    if (!invite) {
      const { data: userData } = await this.supabase.client.auth.getUser();
      const userId = userData.user?.id;
      if (!userId) {
        throw new Error('Not signed in');
      }

      // expires_at is deliberately not sent: the column's default supplies it,
      // and the RLS check that caps it at 7 days compares against the server's
      // now(). Computing it here from the browser clock made the insert fail on
      // any machine running even slightly fast.
      const { data: inserted, error: insertError } = await this.supabase.client
        .from('experience_invites')
        .insert({ experience_id: experienceId, created_by: userId })
        .select('token, expires_at')
        .single();

      if (insertError || !inserted) {
        throw insertError ?? new Error('Failed to create invite link');
      }

      invite = inserted;
    }

    return {
      url: `${location.origin}/join/${invite.token}`,
      expiresAt: new Date(invite.expires_at),
    };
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

  /**
   * Remove a member, or leave yourself (F-236). One RPC for both, because the
   * two are one operation server-side and the difference is a rule rather than
   * a call: `remove_experience_member` admits `p_user_id = auth.uid()` without
   * admin rights, refuses the owner, and records the removal only when it was
   * involuntary — which is what keeps the invite link working for someone who
   * chose to go.
   *
   * Throws the raw error so the caller can distinguish "the owner cannot
   * leave" from a network failure; the messages come from the function.
   */
  async removeMember(experienceId: string, userId: string): Promise<void> {
    const { error } = await this.supabase.client.rpc('remove_experience_member', {
      p_experience_id: experienceId,
      p_user_id: userId,
    });

    if (error) {
      throw error;
    }

    // A removal changes the roster every other surface renders from, so the
    // cached list is re-read rather than patched — the row may also have been
    // the viewer's own, in which case the experience should vanish entirely.
    await this.load();
  }

  /**
   * Move a member between 'member' and 'admin' (F-144). Owner-only server-side;
   * 'owner' is not a value the RPC accepts — transferOwnership is the explicit
   * path for that, with different stakes and a different confirmation.
   */
  async setMemberRole(experienceId: string, userId: string, role: 'admin' | 'member'): Promise<void> {
    const { error } = await this.supabase.client.rpc('set_experience_member_role', {
      p_experience_id: experienceId,
      p_user_id: userId,
      p_role: role,
    });

    if (error) {
      throw error;
    }

    // A role change redraws what every surface offers — moderation buttons,
    // Remove, the sheet's own controls — so re-read rather than patch.
    await this.load();
  }

  /**
   * Hand the trip to another member (F-144). The server moves both halves of
   * ownership atomically — the owner role row and experiences.created_by —
   * and drops the caller to admin; leaving afterwards is a separate,
   * ordinary Leave.
   */
  async transferOwnership(experienceId: string, newOwnerId: string): Promise<void> {
    const { error } = await this.supabase.client.rpc('transfer_experience_ownership', {
      p_experience_id: experienceId,
      p_new_owner: newOwnerId,
    });

    if (error) {
      throw error;
    }

    await this.load();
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

    const experience = toExperience(data);
    this._experiences.update((experiences) =>
      sortByStartDate([experience, ...experiences.filter((e) => e.id !== experience.id)]),
    );
    return experience;
  }
}
