import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { ExperienceCoverComponent } from './experience-cover.component';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { describeCountdown } from '../calendar/calendar-months';
import { AuthService } from '../core/auth.service';
import { describeRpcWriteError, describeWriteError } from '../core/supabase-error';
import { NotificationsService } from '../core/notifications.service';
import { PushService } from '../core/push.service';
import { FriendsService } from '../friends/friends.service';
import { MemberInvitesService } from '../experiences/shell/member-invites.service';
import { BrandMarkComponent } from '../shared/brand-mark.component';
import { ExperienceLoadStateComponent } from '../shared/experience-load-state.component';
import {
  Experience,
  filterExperiences,
  initialsForName,
  isCompleted,
  isUpcoming,
  locationForCard,
  todayLocalIsoDate,
} from './experience';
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

  // The "Up next" hero: the soonest-starting upcoming trip — isUpcoming reads
  // endDate, so today and in-progress both count — or the most recent trip when
  // nothing is ahead. Derived from the *filtered* list so search applies to the
  // hero too, and the service's ascending-startDate order makes the first
  // upcoming match the soonest one.
  protected readonly heroExperience = computed<Experience | null>(() => {
    const list = this.experiences();
    if (list.length === 0) {
      return null;
    }
    return list.find(isUpcoming) ?? list[list.length - 1];
  });

  // Every other upcoming trip, soonest-first (the service's own ascending
  // sort), rendered as small cards under the hero within "Up next" — so the
  // whole upcoming set lives in one place rather than being split across
  // "Up next" and a mixed everything-else list.
  protected readonly upcomingRestExperiences = computed<Experience[]>(() => {
    const heroId = this.heroExperience()?.id;
    return this.experiences().filter((exp) => exp.id !== heroId && isUpcoming(exp));
  });

  // Past trips, most-recent-first. The service's own sort stays strictly
  // ascending — calendar and map consume it — so the reverse lives here.
  protected readonly pastExperiences = computed<Experience[]>(() => {
    const heroId = this.heroExperience()?.id;
    return this.experiences()
      .filter((exp) => exp.id !== heroId && isCompleted(exp))
      .reverse();
  });

  protected readonly locationForCard = locationForCard;

  // null once the hero has ended (the all-past fallback), so the chip simply
  // does not render rather than counting down to a trip that happened.
  protected readonly heroCountdown = computed<string | null>(() => {
    const hero = this.heroExperience();
    return hero ? describeCountdown(hero, todayLocalIsoDate()) : null;
  });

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
    // The bottom nav's Friends badge and the invitations carousel both render
    // here, so both datasets get the same arrive-refresh. FriendsService is
    // RefreshGate-gated; the invites service has no gate, so that one is a
    // plain re-read (it keeps the old list on failure).
    this.friendsService.refresh();
    void this.memberInvitesService.loadMyInvites();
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

  // Carousel position. The raw index tracks the scroller; the clamped computed
  // is what the template reads, so a handled invite leaving the list can never
  // strand a "4 of 3" indicator or an out-of-range active dot.
  private readonly inviteScrollIndex = signal(0);
  protected readonly inviteIndex = computed(() =>
    Math.min(this.inviteScrollIndex(), Math.max(0, this.myInvites().length - 1)),
  );

  protected onInviteScroll(event: Event): void {
    const scroller = event.currentTarget as HTMLElement;
    if (scroller.children.length < 2) {
      return;
    }
    // Stride measured from the cards themselves (width + gap), so a styling
    // change cannot silently desynchronise the dots from the snap points.
    const stride = (scroller.children[1] as HTMLElement).offsetLeft - (scroller.children[0] as HTMLElement).offsetLeft;
    if (stride <= 0) {
      return;
    }
    this.inviteScrollIndex.set(Math.max(0, Math.round(scroller.scrollLeft / stride)));
  }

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
    } catch (err) {
      // Through the describer: the demo account's refusal gets its sentence,
      // anything else the fallback.
      this.inviteError.set(describeRpcWriteError(err, "Couldn't accept the invitation. Try again."));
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
    } catch (err) {
      this.inviteError.set(describeWriteError(err, "Couldn't decline the invitation. Try again."));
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
