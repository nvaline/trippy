import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { NotificationsService } from '../core/notifications.service';

/**
 * Activity — everything that happened to you, on its own screen.
 *
 * It was a block on the dashboard that rendered only when you had something,
 * so it had no empty state, no home of its own, and it competed with the trips
 * for the screen. The badge on the dashboard's nav is the entry point now.
 *
 * That trade is worth naming: notifications used to surface PASSIVELY — you saw
 * them because they were on the home screen. Behind a tab, the badge does all
 * of that work, which is why it has a spec of its own. A badge that stops
 * updating makes notifications invisible rather than merely inconvenient.
 *
 * Read stays explicit (per-row, plus Mark all read). Opening the screen does
 * NOT mark everything read: the badge would always be clearing itself and
 * "unread" would stop meaning "I have not dealt with this".
 */
@Component({
  selector: 'app-activity',
  templateUrl: './activity.component.html',
  imports: [RouterLink, DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ActivityComponent {
  private readonly notificationsService = inject(NotificationsService);
  private readonly router = inject(Router);

  protected readonly notifications = this.notificationsService.notifications;
  protected readonly unreadCount = this.notificationsService.unreadCount;
  /**
   * A failed fetch must not read as "nothing happened" (F-219) — the whole
   * reason the service has always built this signal.
   */
  protected readonly loadFailed = this.notificationsService.loadFailed;
  protected readonly actionError = signal<string | null>(null);

  constructor() {
    // Re-read on page entry (F-154), gated to one run per 2s like every other
    // screen that does this. The dashboard loaded these; arriving here from a
    // stale tab, or from another device, should not show yesterday's list.
    this.notificationsService.refresh();
  }

  /** The retry behind the failure card — ungated, because the user asked. */
  protected retry(): void {
    void this.notificationsService.load();
  }

  protected markRead(id: string): void {
    void this.notificationsService.markRead(id);
  }

  protected markAllRead(): void {
    void this.notificationsService.markAllRead();
  }

  protected async dismiss(id: string): Promise<void> {
    this.actionError.set(null);
    // Says so rather than leaving the row looking ignored: the service removes
    // it locally only once the delete actually lands.
    if (!(await this.notificationsService.dismiss(id))) {
      this.actionError.set("Couldn't dismiss that notification. Try again.");
    }
  }

  /**
   * Whether tapping the row goes anywhere.
   *
   * `notifications.experience_id` is `on delete set null`, so a notification
   * outlives the trip it was about. A row with nothing to open is rendered as
   * plain text rather than as a control that does nothing (F-106) — a dead tap
   * target tells the user they mis-tapped when in fact there is nowhere to go.
   */
  protected canOpen(experienceId: string | null): experienceId is string {
    return experienceId !== null;
  }

  /**
   * Open the trip a notification is about, and mark it read on the way — the
   * act of going to look at the thing IS having read it, and requiring a second
   * tap on "Mark read" afterwards would be the kind of bookkeeping nobody does.
   */
  protected open(id: string, experienceId: string, readAt: Date | null): void {
    if (readAt === null) {
      this.markRead(id);
    }
    void this.router.navigate(['/experiences', experienceId]);
  }
}
