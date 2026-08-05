import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { filterExperiences, initialsForName } from './experience';
import { ExperienceService } from './experience.service';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink, FormsModule, ExperienceLoadStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);
  private readonly experienceService = inject(ExperienceService);
  private readonly friendsService = inject(FriendsService);

  protected readonly searchQuery = signal('');

  // Filtered client-side: the full list is already in memory, so searching
  // costs nothing and needs no round trip.
  protected readonly experiences = computed(() =>
    filterExperiences(this.experienceService.experiences(), this.searchQuery()),
  );
  protected readonly hasExperiences = computed(() => this.experienceService.experiences().length > 0);
  protected readonly pendingFriendRequestCount = computed(() => this.friendsService.incomingRequests().length);

  protected readonly myInitials = computed(() => {
    const displayName = this.authService.profile()?.display_name;
    return displayName ? initialsForName(displayName) : '';
  });

  protected readonly myAvatarUrl = computed(() => this.authService.profile()?.avatar_url ?? null);

  // Invitations to experiences (F-150). Loaded by the service at construction
  // and on user change; accept navigates into the newly joined experience,
  // decline just removes the card.
  private readonly memberInvitesService = inject(MemberInvitesService);
  protected readonly myInvites = this.memberInvitesService.myInvites;
  protected readonly respondingInviteIds = signal<ReadonlySet<string>>(new Set());
  protected readonly inviteError = signal<string | null>(null);

  async acceptInvite(inviteId: string): Promise<void> {
    if (!this.beginResponding(inviteId)) {
      return;
    }
    this.inviteError.set(null);
    try {
      const experienceId = await this.memberInvitesService.accept(inviteId);
      // Membership just changed; the cache must learn the new experience
      // before the detail page's resolver looks it up.
      await this.experienceService.load();
      this.router.navigate(['/experiences', experienceId]);
    } catch {
      this.inviteError.set("Couldn't accept the invitation. Try again.");
    } finally {
      this.endResponding(inviteId);
    }
  }

  async declineInvite(inviteId: string): Promise<void> {
    if (!this.beginResponding(inviteId)) {
      return;
    }
    this.inviteError.set(null);
    try {
      await this.memberInvitesService.decline(inviteId);
    } catch {
      this.inviteError.set("Couldn't decline the invitation. Try again.");
    } finally {
      this.endResponding(inviteId);
    }
  }

  private beginResponding(inviteId: string): boolean {
    if (this.respondingInviteIds().has(inviteId)) {
      return false;
    }
    this.respondingInviteIds.update((ids) => new Set(ids).add(inviteId));
    return true;
  }

  private endResponding(inviteId: string): void {
    this.respondingInviteIds.update((ids) => {
      const next = new Set(ids);
      next.delete(inviteId);
      return next;
    });
  }

  createExperience() {
    this.router.navigate(['/experiences/new']);
  }
}
