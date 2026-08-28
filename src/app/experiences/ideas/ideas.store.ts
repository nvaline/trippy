import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceContext } from '../shell/experience-context';
import { ItineraryStore } from '../itinerary/itinerary.store';
import { Idea } from '../../dashboard/experience';
import { RefreshGate } from '../shared/refresh-gate';
import { describeWriteError, isStaleStateError } from '../../core/supabase-error';
import { BlocksService } from '../../friends/blocks.service';

/**
 * The suggestion board: ideas, votes, and promoting an idea into a real
 * itinerary item.
 *
 * Depends on ItineraryStore, one-directionally — ideas reads the itinerary to
 * tell whether an idea has already been scheduled, and writes to it when one is
 * promoted, while nothing in the itinerary knows ideas exist. The audit read
 * this pair as too entangled to separate; it isn't, because the arrow only
 * points one way.
 */
@Injectable()
export class IdeasStore {
  private readonly authService = inject(AuthService);
  private readonly supabase = inject(SupabaseService);
  private readonly context = inject(ExperienceContext);
  private readonly itineraryStore = inject(ItineraryStore);
  private readonly blocks = inject(BlocksService);

  private readonly refreshGate = new RefreshGate(() => void this.loadIdeas());

  /**
   * The loud/quiet contract (the expenses store's, applied here the same day):
   * the loading flag means "fetching with nothing trustworthy to show", not
   * "fetching" — a re-read keeps the rows already on screen and swaps them in
   * one pass. Loud only for the first-ever load, or after a failed one.
   */
  private everLoaded = false;
  /** Load-path failures only — ideasError doubles as the WRITE error signal. */
  private lastLoadFailed = false;

  constructor() {
    if (this.context.experience) {
      this.loadIdeas();
      this.refreshGate.markLoaded();
    }
  }

  /** Re-read on tab entry / regained visibility — see RefreshGate (F-113). */
  refresh(): void {
    this.refreshGate.run();
  }

  // Ideas
  readonly ideas = signal<Idea[]>([]);
  readonly ideasLoading = signal(false);
  readonly ideasError = signal<string | null>(null);

  /**
   * Bumped by every write to `ideasError` that is NOT the loader clearing up
   * after itself (F-326, applied here as F-327 — TimelinePhotoStore is the
   * reference implementation and carries the full reasoning).
   *
   * The loader reads it before its first await and clears only if it has not
   * moved: a load may retire an error that PREDATES it, never one raised
   * while it was in flight. A counter rather than a boolean because loads
   * overlap.
   */
  private errorGeneration = 0;

  /** Every non-loader-clear write. See `errorGeneration`. */
  private setIdeasError(message: string | null): void {
    this.errorGeneration++;
    this.ideasError.set(message);
  }
  readonly addingIdea = signal(false);
  readonly votingIdeaIds = signal<Set<string>>(new Set());
  readonly deletingIdeaIds = signal<Set<string>>(new Set());
  readonly deleteIdeaError = signal<string | null>(null);

  // The template only ever reads this, never `ideas` raw — which is what lets
  // the block filter (AS-10) live here with zero template change, and react
  // to a block landing mid-session.
  readonly sortedIdeas = computed(() => {
    const blocked = this.blocks.blockedIds();
    const visible =
      blocked.size === 0 ? this.ideas() : this.ideas().filter((idea) => !blocked.has(idea.suggestedById));
    return [...visible].sort((a, b) => b.votes.length - a.votes.length);
  });

  private async loadIdeas(): Promise<void> {
    if (!this.context.experience) {
      return;
    }
    // Read BEFORE any await, so it names the state this load set out from.
    const generationAtStart = this.errorGeneration;

    if (!this.everLoaded || this.lastLoadFailed) {
      this.ideasLoading.set(true);
    }
    const { data, error } = await this.supabase.client
      .from('ideas')
      .select('id, body, suggested_by, idea_votes ( user_id )')
      .eq('experience_id', this.context.experience.id)
      .order('created_at', { ascending: true });

    this.ideasLoading.set(false);
    this.everLoaded = true;

    if (error || !data) {
      this.lastLoadFailed = true;
      this.setIdeasError("Couldn't load ideas. Try again.");
      return;
    }
    this.lastLoadFailed = false;

    // Cleared on a successful read (F-287); write handlers set theirs after
    // awaiting this.
    //
    // But ONLY if nothing set one while this load was in flight (F-326,
    // applied here as F-327). "Write handlers set theirs after awaiting this"
    // holds when the write controls the ordering — and does not when a load
    // that started EARLIER lands LATER. The constructor fires this load
    // un-awaited, so on a slow first read a refusal raised by a write in that
    // window was wiped: no message, nothing done, no way to tell why.
    if (this.errorGeneration === generationAtStart) {
      this.ideasError.set(null);
    }
    // The id, unresolved (F-294): resolving here froze whatever the roster
    // held mid-refresh into the row. The tab resolves at render.
    this.ideas.set(
      data.map((row) => ({
        id: row.id,
        text: row.body,
        suggestedById: row.suggested_by,
        votes: row.idea_votes.map((v) => v.user_id),
      })),
    );
  }

  hasVoted(idea: Idea): boolean {
    const myId = this.authService.userId();
    return !!myId && idea.votes.includes(myId);
  }

  isVoting(ideaId: string): boolean {
    return this.votingIdeaIds().has(ideaId);
  }

  async toggleVote(idea: Idea): Promise<void> {
    const myId = this.authService.userId();
    if (!myId || this.isVoting(idea.id)) {
      return;
    }

    this.votingIdeaIds.update((ids) => new Set(ids).add(idea.id));
    const alreadyVoted = this.hasVoted(idea);

    const { error } = alreadyVoted
      ? await this.supabase.client.from('idea_votes').delete().eq('idea_id', idea.id).eq('user_id', myId)
      : await this.supabase.client.from('idea_votes').insert({ idea_id: idea.id, user_id: myId });

    if (error) {
      // A vote cast from another tab makes this a 23505 on
      // (idea_id, user_id) — "you already did this", not "try again". The
      // re-read runs first because loadIdeas clears this same signal (F-287).
      if (isStaleStateError(error)) {
        await this.loadIdeas();
      }
      this.setIdeasError(describeWriteError(error, "Couldn't save your vote. Try again."));
    } else {
      this.setIdeasError(null);
      this.ideas.update((ideas) =>
        ideas.map((i) =>
          i.id === idea.id
            ? { ...i, votes: alreadyVoted ? i.votes.filter((v) => v !== myId) : [...i.votes, myId] }
            : i,
        ),
      );
    }

    this.votingIdeaIds.update((ids) => {
      const next = new Set(ids);
      next.delete(idea.id);
      return next;
    });
  }

  /** Derived from the real itinerary data's source_idea_id, rather than a local map, so it survives a reload. */
  itineraryItemIdForIdea(ideaId: string): string | null {
    return this.itineraryStore.itinerary().find((item) => item.sourceIdeaId === ideaId)?.id ?? null;
  }

  addIdeaToItinerary(idea: Idea, date: string, startTime: string, endTime: string | null, isPrivate: boolean) {
    this.itineraryStore.planItemFromIdea(date, startTime, endTime, idea.text, isPrivate, [], idea.id);
  }

  /**
   * Returns whether the post landed, so the tab can restore the typed text on
   * failure instead of discarding it (F-156) — the contract
   * `ExperienceChatStore.sendMessage` has always had. One deliberate
   * difference: the guard's early return is `true`, because a blank or
   * signed-out submit is not a failed post — there is nothing worth restoring
   * and no error was shown, so handing back `false` would tell the tab
   * something went wrong when nothing happened at all.
   */
  async addIdea(text: string): Promise<boolean> {
    const trimmed = text.trim();
    const userId = this.authService.userId();
    if (!trimmed || !this.context.experience || !userId) {
      return true;
    }

    this.addingIdea.set(true);
    this.setIdeasError(null);

    const { data: inserted, error } = await this.supabase.client
      .from('ideas')
      .insert({ experience_id: this.context.experience.id, suggested_by: userId, body: trimmed })
      .select('id')
      .single();

    this.addingIdea.set(false);

    if (error || !inserted) {
      this.setIdeasError(describeWriteError(error, "Couldn't add that idea. Try again."));
      return false;
    }

    this.ideas.update((ideas) => [...ideas, { id: inserted.id, text: trimmed, suggestedById: userId, votes: [] }]);
    return true;
  }

  isDeletingIdea(ideaId: string): boolean {
    return this.deletingIdeaIds().has(ideaId);
  }

  async deleteIdea(ideaId: string): Promise<void> {
    if (this.isDeletingIdea(ideaId)) {
      return;
    }

    this.deletingIdeaIds.update((ids) => new Set(ids).add(ideaId));
    this.deleteIdeaError.set(null);

    const { error } = await this.supabase.client.from('ideas').delete().eq('id', ideaId);

    if (error) {
      if (isStaleStateError(error)) {
        await this.loadIdeas();
      }
      this.deleteIdeaError.set(describeWriteError(error, "Couldn't delete that idea. Try again."));
    } else {
      this.ideas.update((ideas) => ideas.filter((i) => i.id !== ideaId));
    }

    this.deletingIdeaIds.update((ids) => {
      const next = new Set(ids);
      next.delete(ideaId);
      return next;
    });
  }
}
