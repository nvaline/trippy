import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ExperienceCoverComponent } from './experience-cover.component';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { NotificationsService } from '../core/notifications.service';
import { PushService } from '../core/push.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/member-invites.service';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import { filterExperiences, initialsForName } from './experience';
import { ExperienceService } from './experience.service';

@Component({
  selector: 'app-dashboard',
  templateUrl: './dashboard.component.html',
  imports: [RouterLink, FormsModule, ExperienceLoadStateComponent, BrandMarkComponent, DatePipe, ExperienceCoverComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent implements OnInit {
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

  // Notifications (F-143). Written only by security-definer triggers — an
  // experience deleted, or an itinerary item you were attending removed — and
  // until now nothing read them, so they accumulated where nobody could see
  // them. Loaded by the service at construction and on user change.
  private readonly notificationsService = inject(NotificationsService);
  protected readonly notifications = this.notificationsService.notifications;
  protected readonly unreadCount = this.notificationsService.unreadCount;
  protected readonly notificationError = signal<string | null>(null);
  // The service has always built this signal for exactly this purpose and no
  // template read it, so a failed fetch removed the whole section and looked
  // like "you have no notifications" (F-219).
  protected readonly notificationsLoadFailed = this.notificationsService.loadFailed;

  // Web push (WP-A2): the in-context enable affordance. Permission is asked
  // here, never at boot, and only while asking is possible — a denied browser
  // shows nothing on later visits (the once-only explanation lives in
  // deniedJustNow).
  protected readonly push = inject(PushService);

  enablePush(): void {
    void this.push.enable();
  }

  ngOnInit(): void {
    // The cards carry an avatar stack and a "+N" head count off the same cached
    // roster the experience page reads, and this is where you check who is on a
    // trip before opening it — so it goes stale in the one place people look
    // first (F-285). Gated on the root service, so this shares its window with
    // the experience page rather than adding a second one.
    this.experienceService.refresh();
    // Same reasoning, arriving with WP-A2: push gave notifications a second
    // surface that updates live, so the in-app one can no longer be
    // load-once-per-session.
    this.notificationsService.refresh();
  }

  retryNotifications(): void {
    void this.notificationsService.load();
  }

  markNotificationRead(id: string): void {
    void this.notificationsService.markRead(id);
  }

  markAllNotificationsRead(): void {
    void this.notificationsService.markAllRead();
  }

  async dismissNotification(id: string): Promise<void> {
    this.notificationError.set(null);
    // Says so rather than leaving the row sitting there looking ignored: the
    // service only removes it locally once the delete actually lands.
    if (!(await this.notificationsService.dismiss(id))) {
      this.notificationError.set("Couldn't dismiss that notification. Try again.");
    }
  }

  // Invitations to experiences (F-150). Loaded by the service at construction
  // and on user change; accept navigates into the newly joined experience,
  // decline just removes the card.
  private readonly memberInvitesService = inject(MemberInvitesService);
  protected readonly myInvites = this.memberInvitesService.myInvites;
  protected readonly respondingInviteIds = signal<ReadonlySet<string>>(new Set());
  protected readonly inviteError = signal<string | null>(null);
  // Same as notifications above: an invitation nobody sees is an invitation
  // nobody accepts (F-219).
  protected readonly invitesLoadFailed = this.memberInvitesService.loadFailed;

  retryInvites(): void {
    void this.memberInvitesService.loadMyInvites();
  }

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
