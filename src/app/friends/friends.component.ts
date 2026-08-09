import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { FriendsService } from './friends.service';
import { UserSearchResult } from './friends';

// Search moved from an exact EMAIL match to an exact USERNAME match, which is
// what retires ACCEPTED.md's oracle residual: guessing an address told you
// whether it was registered, and a username is public by design.
//
// This only gates when the app bothers to call search_users; the RPC's exact
// match is the actual anti-fishing enforcement. It mirrors
// profiles_username_format so obviously-wrong input never fires a request and
// draws a confusing "no users found".
const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;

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

  protected isQueryValidUsername(): boolean {
    // Lowercased first: someone typing "Dana" is looking for "dana", and the
    // stored form is always lowercase.
    return USERNAME_PATTERN.test(this.query.trim().toLowerCase());
  }

  async search(): Promise<void> {
    const query = this.query.trim().toLowerCase();
    if (!USERNAME_PATTERN.test(query) || this.searching()) {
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
      this.actionError.set(err instanceof Error ? err.message : "Couldn't complete that action. Try again.");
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
