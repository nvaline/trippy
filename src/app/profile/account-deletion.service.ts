import { Injectable, inject } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';

/**
 * Closing an account (F-243).
 *
 * The order here is the whole design, and it is not the order the UI implies.
 * **Storage first, database second** — storage objects are not reachable from
 * SQL, so `delete_my_account()` can drop an experience's rows but never its
 * files. Anything the RPC is going to delete has to be emptied from the client
 * before it is called, which is the same ordering `deleteExperience` already
 * documents for a single experience.
 *
 * What the RPC then does is *anonymise*, not cascade: the auth user is
 * destroyed and the profile row survives as a scrubbed shell, so the group's
 * expenses, photos and messages keep resolving. Deleting them would rewrite
 * what other members owe each other, silently.
 */
@Injectable({ providedIn: 'root' })
export class AccountDeletionService {
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly experienceService = inject(ExperienceService);

  /**
   * Experiences this user owns with nobody else in them — the ones the RPC will
   * delete outright, and therefore the ones whose storage must be cleared here.
   *
   * Shown to the user before they confirm, because "your solo trips and their
   * photos are destroyed" is the part of this that cannot be undone and is not
   * obvious from "delete my account".
   */
  soloOwnedExperiences(): { id: string; name: string }[] {
    const me = this.authService.userId();
    if (!me) {
      return [];
    }
    return this.experienceService
      .experiences()
      .filter((experience) => experience.createdBy === me && experience.members.length <= 1)
      .map((experience) => ({ id: experience.id, name: experience.name }));
  }

  /**
   * Deletes the account, or throws.
   *
   * Throwing rather than returning a flag is deliberate: a partial failure here
   * must not read as success, and the storage pass in particular can fail in a
   * way that would leave files behind with no owner able to reach them.
   */
  async deleteAccount(): Promise<void> {
    const me = this.authService.userId();
    if (!me) {
      throw new Error('Not signed in');
    }

    // 1. Storage for experiences the RPC will delete. deleteExperience empties
    //    the folder by LISTING it rather than trusting the media table — an
    //    upload that wrote the object and failed before the row is invisible to
    //    a media-driven sweep — and throws rather than leaving files behind.
    for (const experience of this.soloOwnedExperiences()) {
      await this.experienceService.deleteExperience(experience.id);
    }

    // 2. Their avatar. Path convention is `<user_id>/avatar` (no extension, so
    //    re-uploading overwrites in place), which is what makes this one path
    //    rather than a listing.
    await this.supabase.client.storage.from('avatars').remove([`${me}/avatar`]);

    // 3. The database. Everything above is best-effort cleanup of things SQL
    //    cannot see; this is the step that actually ends the account.
    const { error } = await this.supabase.client.rpc('delete_my_account');
    if (error) {
      throw error;
    }

    // 4. Sign out locally. The session's user no longer exists, so the tokens
    //    are already dead server-side — this clears them from this device
    //    rather than leaving a signed-in-looking shell behind.
    await this.authService.signOut();
  }
}
