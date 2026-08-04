import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../core/supabase.service';
import { clearOnUserChange } from '../core/user-scoped';

/**
 * How long a signed URL is valid for. Comfortably longer than any plausible
 * session: this cache is read by the timeline, which lives as long as
 * ExperienceDetailComponent — the shell for all five tabs, not destroyed by
 * switching between them. At the previous one-hour TTL, leaving the app open on
 * a trip page (the exact thing it's for) turned every thumbnail into a broken
 * image until a full reload.
 */
export const SIGNED_URL_TTL_SECONDS = 60 * 60 * 12;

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

  constructor() {
    // A signed URL is a bearer capability for an object in a private bucket:
    // it keeps working after sign-out, and its own expiry is the only thing
    // that stops it. Holding one past a user change would hand the next
    // account a working link to the previous account's photos (F-153/F-127).
    clearOnUserChange(() => this.cache.clear());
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
   * Drops paths whose objects no longer exist, so a deleted-then-recreated
   * path can't serve the old URL. Called by the delete paths.
   */
  forget(paths: string[]): void {
    for (const path of paths) {
      this.cache.delete(path);
    }
  }
}
