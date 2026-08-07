import { Injectable, computed, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceMember, experienceDays } from '../dashboard/experience';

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

  isMe(member: { id: string }): boolean {
    return member.id === this.authService.userId();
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
      }
    );
  }

  resolveAuthor(authorId: string): ExperienceMember {
    return (
      this.experience?.members.find((m) => m.id === authorId) ?? {
        id: authorId,
        displayName: 'Unknown user',
        initials: '?',
        color: 'bg-gray-400',
      }
    );
  }

  /** Null author_id means a system message (e.g. "new event added"), not attached to any user. */
  resolveAuthorOrNull(authorId: string | null): ExperienceMember | null {
    return authorId ? this.resolveAuthor(authorId) : null;
  }
}
