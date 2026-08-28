import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { FriendsService } from './friends.service';
import { UserSearchResult } from './friends';
import { describeWriteError } from '../core/supabase-error';

// Deliberately simple/permissive: this only gates when the app bothers to
// call search_users, not a full RFC 5322 validator. The RPC itself requires
// an exact email match, which is the actual anti-fishing enforcement — this
// regex just avoids firing a request (and showing a confusing "no users
// found") for obviously-not-an-email input.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Component({
  selector: 'app-friends',
  templateUrl: './friends.component.html',
  imports: [FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FriendsComponent {
  protected readonly friendsService = inject(FriendsService);

  protected query = '';
  protected readonly searching = signal(false);
  protected readonly searchError = signal<string | null>(null);
  protected readonly searchResults = signal<UserSearchResult[] | null>(null);

  protected readonly pendingActionIds = signal<Set<string>>(new Set());
  protected readonly actionError = signal<string | null>(null);

  constructor() {
    // Re-read on page entry (F-154). The service is root-provided and loaded
    // once at construction, so without this a request accepted on another
    // device — or in another tab — never appeared until a full reload. Gated to
    // one run per 2s by RefreshGate, the same way every experience-scoped store
    // handles tab entry (F-113).
    this.friendsService.refresh();
  }

  /** The retry behind "Couldn't load your friends" — ungated, since the user asked. */
  protected retryLoad(): void {
    void this.friendsService.load();
  }

  protected isQueryValidEmail(): boolean {
    return EMAIL_PATTERN.test(this.query.trim());
  }

  async search(): Promise<void> {
    const query = this.query.trim();
    if (!EMAIL_PATTERN.test(query) || this.searching()) {
      return;
    }

    this.searching.set(true);
    this.searchError.set(null);
    this.searchResults.set(null);

    try {
      const results = await this.friendsService.searchUsers(query);
      this.searchResults.set(results);
    } catch {
      this.searchError.set("Couldn't search right now. Try again.");
    } finally {
      this.searching.set(false);
    }
  }

  private isPending(id: string): boolean {
    return this.pendingActionIds().has(id);
  }

  protected isSendPending(userId: string): boolean {
    return this.isPending(userId);
  }

  protected isFriendshipPending(friendshipId: string): boolean {
    return this.isPending(friendshipId);
  }

  private async withPending(id: string, action: () => Promise<void>): Promise<void> {
    if (this.isPending(id)) {
      return;
    }

    this.pendingActionIds.update((ids) => new Set(ids).add(id));
    this.actionError.set(null);

    try {
      await action();
    } catch (err) {
      // Through the describer: the demo account's refusal gets its sentence
      // (2026-08-27); a service's own Error keeps its message; the rest the
      // fallback.
      this.actionError.set(
        err instanceof Error ? err.message : describeWriteError(err, "Couldn't complete that action. Try again."),
      );
    } finally {
      this.pendingActionIds.update((ids) => {
        const next = new Set(ids);
        next.delete(id);
        return next;
      });
    }
  }

  async sendRequest(userId: string): Promise<void> {
    await this.withPending(userId, async () => {
      await this.friendsService.sendRequest(userId);
      this.searchResults.update((results) =>
        results?.map((r) => (r.id === userId ? { ...r, relationship: 'pending-outgoing' } : r)) ?? null,
      );
    });
  }

  async acceptRequest(friendshipId: string): Promise<void> {
    await this.withPending(friendshipId, () => this.friendsService.acceptRequest(friendshipId));
  }

  async declineRequest(friendshipId: string): Promise<void> {
    await this.withPending(friendshipId, () => this.friendsService.declineRequest(friendshipId));
  }

  async cancelRequest(friendshipId: string): Promise<void> {
    await this.withPending(friendshipId, () => this.friendsService.cancelRequest(friendshipId));
  }

  async removeFriend(friendshipId: string): Promise<void> {
    await this.withPending(friendshipId, () => this.friendsService.removeFriend(friendshipId));
  }
}
