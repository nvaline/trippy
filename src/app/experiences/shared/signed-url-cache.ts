import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { clearOnUserChange } from '../../core/user-scoped';

/**
 * How long a signed URL is valid for — **a revocation window, and nothing
 * else** (F-189).
 *
 * A signed URL is a bearer capability. It keeps working after sign-out, after
 * removal from an experience, after account deletion; its own expiry is the
 * only thing that stops it. So this number is the answer to "how long does
 * someone who has just lost access keep working links to the group's photos",
 * and there are three one-tap ways to lose access as of 2026-08-10 (leave,
 * be removed, delete your account).
 *
 * It was 12 hours, for a UX reason this constant no longer carries: a page left
 * continuously visible past the TTL had its URLs expire in the DOM and stayed
 * broken until a full reload, because no `<img>` had an error handler. They do
 * now — see `refresh()` below — so an expired URL repairs itself on the next
 * paint and the TTL is free to be short.
 *
 * Note what this constant was NOT protecting, despite the ledger saying so for
 * a while: F-165's re-download problem is fixed by the *cache*, not the TTL.
 * Paths are memoised and re-signed only past half-life, so a store refresh
 * reuses URLs and the `[src]` bindings stay byte-identical however short this
 * is.
 *
 * `scripts/signed-url-ttl.test.mjs` pins this value, so raising it has to
 * argue with F-189 first.
 */
export const SIGNED_URL_TTL_SECONDS = 60 * 60;

/**
 * A URL is re-signed once it is older than this fraction of its TTL, so a URL
 * handed out now still has half its life left. Nothing may hold one longer than
 * the remaining half without asking again.
 */
const REFRESH_AFTER_FRACTION = 0.5;

interface CachedUrl {
  readonly url: string;
  readonly signedAt: number;
}

/**
 * Signed URLs for the private `media` bucket, cached by storage path.
 *
 * The point is **URL stability**, not saving the signing call. Signing is cheap
 * (500 paths in one ~364 ms request), but a re-signed URL is a *different*
 * string — the token embeds its own issue and expiry — so re-signing on every
 * store refresh changed every `<img [src]>`, bypassed the browser's HTTP cache
 * and re-downloaded the whole visible grid at full resolution. Tab entry and
 * `visibilitychange` both trigger that refresh, which made alt-tabbing back to a
 * trip page cost a full timeline's egress (F-165).
 *
 * With paths cached, a refresh re-reads the rows but reuses the URLs, so the
 * `[src]` bindings are byte-identical and the browser serves from cache.
 *
 * Root-provided rather than owned by TimelinePhotoStore because
 * PhotoDetailComponent is a *sibling* route: it can inject neither the
 * component-provided store nor ExperienceContext, so it signs its own URLs.
 * Sharing the cache means tapping a grid photo reuses the URL the grid already
 * holds instead of signing the same object a second time.
 */
@Injectable({ providedIn: 'root' })
export class SignedUrlCache {
  private readonly supabase = inject(SupabaseService);

  private cache = new Map<string, CachedUrl>();

  /**
   * Paths whose repair has already been attempted and failed.
   *
   * One attempt each, for a reason worth keeping: from the client, an *expired*
   * URL and a *revoked* one are indistinguishable — both are a 400 on an
   * `<img>`. The expired case is repaired by re-signing; the revoked case is
   * refused by RLS and must settle into a broken image rather than a request
   * loop that re-signs on every re-render, forever, for someone who is no
   * longer a member.
   */
  private readonly failedRepairs = new Set<string>();

  constructor() {
    // A signed URL is a bearer capability for an object in a private bucket:
    // it keeps working after sign-out, and its own expiry is the only thing
    // that stops it. Holding one past a user change would hand the next
    // account a working link to the previous account's photos (F-153/F-127).
    clearOnUserChange(() => {
      this.cache.clear();
      this.failedRepairs.clear();
    });
  }

  /**
   * Signs `paths`, reusing any cached URL that still has more than half its
   * life left. Returns URLs in the same order as `paths`, or null if the
   * signing request failed — callers treat that as a load failure rather than
   * rendering a partial grid.
   *
   * Paths that resolve to no URL are returned as null *entries* rather than
   * failing the batch: one unsignable object shouldn't blank the timeline.
   */
  async signAll(paths: string[]): Promise<(string | null)[] | null> {
    if (paths.length === 0) {
      return [];
    }

    const now = Date.now();
    const stale = [...new Set(paths.filter((path) => !this.isFresh(path, now)))];

    if (stale.length > 0) {
      const { data, error } = await this.supabase.client.storage
        .from('media')
        .createSignedUrls(stale, SIGNED_URL_TTL_SECONDS);

      if (error || !data) {
        return null;
      }

      // createSignedUrls resolves in request order, and reports a per-object
      // failure as a null signedUrl rather than erroring the batch.
      data.forEach((entry, i) => {
        const path = stale[i];
        if (path && entry.signedUrl) {
          this.cache.set(path, { url: entry.signedUrl, signedAt: now });
        }
      });
    }

    return paths.map((path) => this.cache.get(path)?.url ?? null);
  }

  /** Signs a single path. Null if it could not be signed. */
  async sign(path: string): Promise<string | null> {
    const urls = await this.signAll([path]);
    return urls?.[0] ?? null;
  }

  private isFresh(path: string, now: number): boolean {
    const cached = this.cache.get(path);
    if (!cached) {
      return false;
    }
    return now - cached.signedAt < SIGNED_URL_TTL_SECONDS * 1000 * REFRESH_AFTER_FRACTION;
  }

  /**
   * Re-signs a path whose URL stopped working, and returns the new URL — or
   * null if it cannot be signed, which is the answer for someone who is no
   * longer a member.
   *
   * Called from an `(error)` binding on the elements that render these URLs.
   * That is what makes a one-hour TTL affordable: expiry stops being a broken
   * image until reload and becomes a repair on the next paint.
   *
   * **At most one attempt per path.** See `failedRepairs` — a revoked URL
   * fails identically to an expired one, and retrying it on every re-render
   * would be a loop rather than a fix.
   */
  async refresh(path: string): Promise<string | null> {
    if (this.failedRepairs.has(path)) {
      return null;
    }

    this.cache.delete(path);
    const url = await this.sign(path);
    if (!url) {
      this.failedRepairs.add(path);
    }
    return url;
  }

  /**
   * Drops every cached URL for one experience.
   *
   * Media paths are `<experience_id>/<uuid>…`, which is the same convention the
   * storage policies authorize on — so the prefix is not a guess, it is the
   * bucket's own scoping rule.
   */
  forgetExperience(experienceId: string): void {
    const prefix = `${experienceId}/`;
    for (const path of [...this.cache.keys()]) {
      if (path.startsWith(prefix)) {
        this.cache.delete(path);
        this.failedRepairs.delete(path);
      }
    }
  }

  /**
   * Drops paths whose objects no longer exist, so a deleted-then-recreated
   * path can't serve the old URL. Called by the delete paths, and by leaving an
   * experience — nothing can revoke a URL this client already holds, but it can
   * stop holding it.
   */
  forget(paths: string[]): void {
    for (const path of paths) {
      this.cache.delete(path);
      // A path that is being forgotten deliberately deserves a fresh attempt if
      // it comes back; the one-shot guard is for repair loops, not for this.
      this.failedRepairs.delete(path);
    }
  }
}
