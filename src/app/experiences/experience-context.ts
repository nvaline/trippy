import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import {
  ExperienceMember,
  colorForId,
  experienceDays,
  initialsForName,
  isExperienceOrganiser,
  presentableName,
} from '../dashboard/experience';

/**
 * The identity of the experience currently being viewed, plus the handful of
 * lookups that every feature on the page needs: who am I, who wrote this row.
 *
 * Provided once at ExperienceDetailComponent level and injected by each of the
 * page's stores, so the "which experience is this" lookup happens in exactly
 * one place rather than being repeated per store. Not `providedIn: 'root'` —
 * it is scoped to one experience and torn down with the page.
 *
 * Route params are read from the snapshot, which is safe here: every
 * navigation into /experiences/:id comes from a different route config, so
 * Angular destroys and recreates the component rather than reusing it with a
 * new :id. (PhotoDetailComponent is the opposite case — its :photoId genuinely
 * changes in place, which is why it reads params reactively.)
 */
@Injectable()
export class ExperienceContext {
  private readonly route = inject(ActivatedRoute);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);

  readonly experienceId = this.route.snapshot.paramMap.get('id')!;

  /**
   * A getter, not a field captured at construction.
   *
   * getById() reads ExperienceService's experiences signal, so reading it here
   * on every access means anything that renders `experience` — the hero, the
   * day grid, the calendar — re-renders when the cached row changes. As a
   * captured field it was a snapshot taken once per page load, and an edit
   * (F-142) would have persisted correctly while the open page kept showing
   * the old name and dates until you navigated away.
   *
   * Every call site keeps working unchanged: property syntax doesn't change.
   */
  get experience() {
    return this.experienceService.getById(this.experienceId);
  }

  readonly days = computed(() => {
    const experience = this.experience;
    return experience ? experienceDays(experience) : [];
  });

  // ---- deleted out from under us (F-115) ---------------------------------

  private readonly supabase = inject(SupabaseService);

  /**
   * True once a re-read has confirmed this experience is gone from the server.
   *
   * Distinct from `!experience`, which is also how a bad link and a cold load
   * present. This one means *we were rendering it and now it is not there*,
   * which is the difference between "It may have been removed" and a definite
   * "This trip was deleted" — and the user has usually just been told by a
   * failed action, so the vaguer wording reads as a second thing going wrong.
   */
  readonly deleted = signal(false);

  private verifying = false;

  /**
   * The counter value this page has already accounted for.
   *
   * An `effect` runs once when it is created, and `rowGoneAt` is a running
   * total the app has been incrementing since startup — so without a baseline
   * every experience page would open by asking the server whether it still
   * exists, on the strength of a failure that happened on some earlier screen.
   */
  private lastSeenRowGone = this.supabase.rowGoneAt();

  constructor() {
    // The client used to turn a permanent condition into an infinite retry
    // loop: 22 seconds after another member deleted the trip, this page still
    // rendered the title, the members, the chat history and an expenses tab
    // reading "You owe $4.00" with live settle-up buttons (F-115).
    //
    // Verification, not inference. `rowGoneAt` is a *hint* keyed on HTTP status
    // (see SupabaseService), so this asks the server before it believes
    // anything; a false positive costs one GET and changes nothing. Once the
    // list is re-read, `experience` is a live getter over it, so the shell's
    // existing "not found" branch takes over on its own.
    effect(() => {
      const at = this.supabase.rowGoneAt();
      if (at === this.lastSeenRowGone) {
        return;
      }
      this.lastSeenRowGone = at;
      void this.verifyStillExists();
    });
  }

  private async verifyStillExists(): Promise<void> {
    // A burst of failures is one question. Without this, a page that fires
    // several doomed writes would queue a re-read per failure — and a re-read
    // that itself 403s would bump the counter it is reacting to.
    if (this.verifying || this.deleted()) {
      return;
    }

    this.verifying = true;
    try {
      await this.experienceService.load();
      // Only when the fetch actually succeeded. A failed re-read leaves the
      // list empty too, and calling that a deletion is exactly the confident
      // lie F-063 was about.
      if (!this.experienceService.loadFailed() && !this.experience) {
        this.deleted.set(true);
      }
    } finally {
      this.verifying = false;
    }
  }

  isMe(member: { id: string }): boolean {
    return member.id === this.authService.userId();
  }

  /**
   * Whether the viewer may moderate this trip's content (F-275).
   *
   * Lives here rather than in each tab so no component has to inject
   * AuthService just to ask — and because every surface asking the same
   * question must get the same answer as the server, which gates the DELETE
   * policies on `is_experience_admin()`.
   */
  isOrganiser(): boolean {
    return isExperienceOrganiser(this.experience, this.authService.userId());
  }

  /**
   * The current user as an ExperienceMember.
   *
   * Falls back to a member built from the real auth user id (never a different
   * member) if the local members list hasn't caught up yet — `?? members[0]`
   * used to substitute an arbitrary other member here, which silently made
   * someone else the owner/attendee of whatever the current user created.
   */
  me(): ExperienceMember {
    const userId = this.authService.userId();
    return (
      this.experience?.members.find((m) => m.id === userId) ?? {
        id: userId ?? '',
        displayName: 'You',
        initials: '?',
        color: 'bg-gray-400',
        // Never 'owner': a placeholder standing in for a member the list has
        // not caught up on must not be read as owning anything.
        role: 'member',
      }
    );
  }

  /**
   * Profiles of people who are NOT on the roster any more but whose ids still
   * appear in content — a removed member's unsettled share, a leaver's chat
   * messages, a deleted account's photos (F-225).
   *
   * Their profiles still exist by design: removal deletes the membership row
   * only, and account deletion anonymises the profile to a "Deleted user"
   * shell rather than cascading (F-243). `display_name`/`avatar_url` are
   * app-readable columns, so resolving them is a permitted read, and it is
   * what makes a stranded debt say WHO owes instead of a grey "?" — and what
   * makes the privacy policy's "shown as Deleted user" sentence render true.
   */
  private readonly departedProfiles = signal<ReadonlyMap<string, ExperienceMember>>(new Map());
  private readonly departedLookups = new Set<string>();

  /**
   * True when this id is not on the current roster — the "(no longer a member)"
   * marker's question.
   *
   * Returns false while the roster is being re-read, because a roster we are
   * part-way through refreshing cannot answer this: the cached list is still the
   * OLD one, so somebody who joined since it was fetched is absent for reasons
   * that have nothing to do with leaving (F-285). The roster and the expenses
   * that reference it refresh as two independent fetches, so without this the
   * marker still lands on a live member whenever the expenses query wins.
   *
   * The cost is deliberate and should stay: a genuinely departed member's marker
   * blinks off for one round-trip on each refresh. A brief flicker beats a wrong
   * label beside a live debt — do not "fix" the flicker by removing this.
   */
  isDeparted(userId: string): boolean {
    if (this.experienceService.loading()) {
      return false;
    }

    return !!this.experience && !this.experience.members.some((m) => m.id === userId);
  }

  resolveAuthor(authorId: string): ExperienceMember {
    const current = this.experience?.members.find((m) => m.id === authorId);
    if (current) {
      return current;
    }

    const departed = this.departedProfiles().get(authorId);
    if (departed) {
      return departed;
    }

    this.lookUpDepartedProfile(authorId);
    return {
      id: authorId,
      displayName: 'Unknown user',
      initials: '?',
      color: 'bg-gray-400',
      // Never 'owner': a placeholder standing in for a member the list has
      // not caught up on must not be read as owning anything.
      role: 'member',
    };
  }

  private lookUpDepartedProfile(userId: string): void {
    if (this.departedLookups.has(userId)) {
      return;
    }
    this.departedLookups.add(userId);

    // Deferred: resolveAuthor is called from templates mid-render, and kicking
    // off work that writes a signal belongs after the current pass.
    queueMicrotask(() => {
      void (async () => {
        const { data } = await this.supabase.client
          .from('profiles')
          .select('id, display_name, avatar_url')
          .eq('id', userId)
          .maybeSingle();
        // No row (or a failed read) leaves the placeholder — and the lookup is
        // deliberately not retried: a profile that does not exist now will not
        // exist on the next render either, and re-asking per render is a loop.
        if (!data) {
          return;
        }

        const displayName = presentableName(data.display_name);
        this.departedProfiles.update((profiles) =>
          new Map(profiles).set(userId, {
            id: userId,
            displayName,
            initials: initialsForName(displayName),
            color: colorForId(userId),
            role: 'member',
          }),
        );
      })();
    });
  }

  /** Null author_id means a system message (e.g. "new event added"), not attached to any user. */
  resolveAuthorOrNull(authorId: string | null): ExperienceMember | null {
    return authorId ? this.resolveAuthor(authorId) : null;
  }
}
