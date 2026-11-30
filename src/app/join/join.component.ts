import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { DeadEndComponent } from '../shared/dead-end.component';
import { SIGNUPS_CLOSED_MESSAGE, SignupAvailability } from '../core/signup-availability';

/** What `preview_experience_invite` answers, for someone who may have no account. */
interface InvitePreview {
  status: 'valid' | 'expired' | 'invalid';
  experienceName: string | null;
  inviterName: string | null;
  memberCount: number | null;
}

/**
 * The invite link's landing page (F-245).
 *
 * **This route is deliberately unguarded**, and that one fact is the finding.
 * With `authGuard` on it, every stranger a share link delivered was rewritten
 * to `/login` before this component rendered a character — so the app's only
 * growth loop asked people to sign in to an account they did not have, without
 * ever saying what they had been invited to.
 *
 * So the page has to work for someone with no session. It previews the
 * invitation through an `anon`-executable RPC that returns the trip name, the
 * inviter and a head count — strictly less than the token already grants, since
 * anyone holding it can simply join and read everything. See the migration for
 * the full reasoning.
 */
@Component({
  selector: 'app-join',
  templateUrl: './join.component.html',
  imports: [RouterLink, BrandMarkComponent, DeadEndComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JoinComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly experienceService = inject(ExperienceService);
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);

  protected readonly error = signal<string | null>(null);
  protected readonly preview = signal<InvitePreview | null>(null);
  protected readonly token = signal<string | null>(null);

  /** Signed out: show the invitation rather than trying to accept it. */
  protected readonly signedOut = computed(() => !this.authService.userId());

  /**
   * Where "Create an account" goes — through the same `returnUrl` the guard
   * would have written, so signing up lands back here and the join completes.
   */
  protected readonly returnUrl = computed(() => `/join/${this.token() ?? ''}`);

  // Portfolio mode: a stranger cannot create the account the invite asks for,
  // so the screen says so instead of offering a signup that will be refused.
  protected readonly signupsOpen = inject(SignupAvailability).open;
  protected readonly closedMessage = SIGNUPS_CLOSED_MESSAGE;

  async ngOnInit(): Promise<void> {
    const token = this.route.snapshot.paramMap.get('token');
    if (!token) {
      this.error.set('This invite link is invalid.');
      return;
    }
    this.token.set(token);

    // Previewed FIRST, and for everyone. Signed out it is the whole page;
    // signed in it turns "Joining experience…" into the name of the thing
    // being joined, which is worth the one round trip.
    const { data } = await this.supabase.client.rpc('preview_experience_invite', { p_token: token });
    const row = data?.[0];
    if (row) {
      this.preview.set({
        status: row.status as InvitePreview['status'],
        experienceName: row.experience_name,
        inviterName: row.inviter_name,
        memberCount: row.member_count,
      });
    }

    // A stranger stops here: the template shows them what they were invited to
    // and offers an account. Joining needs one, and the RPC refuses `anon`
    // anyway — the check is here so the page never asks and fails.
    if (this.signedOut()) {
      return;
    }

    try {
      const experience = await this.experienceService.joinByToken(token);
      await this.router.navigate(['/experiences', experience.id]);
    } catch {
      this.error.set('This invite is invalid or has expired.');
    }
  }
}
