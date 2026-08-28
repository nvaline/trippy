import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { PhotoDetailComponent } from '../app/experiences/photo/photo-detail.component';
import { AuthService } from '../app/core/auth.service';
import { SupabaseService } from '../app/core/supabase.service';
import { ExperienceService } from '../app/dashboard/experience.service';
import { SignedUrlCache } from '../app/experiences/shared/signed-url-cache';
import { BlocksService } from '../app/friends/blocks.service';
import { blocksServiceStub } from './store-stubs';

/**
 * A render harness for the photo viewer's specs.
 *
 * The three specs that predate it each hand-rolled their own PostgREST fake,
 * and each stubbed a slightly different subset of what the component injects —
 * two of them provided a `SignedUrlCache` with only `sign`, which throws the
 * moment anything touches the repair or preload paths. Worse, none provided
 * `BlocksService`, so every one of them constructed the real root service and
 * survived only because the fake query builder happened to be thenable.
 *
 * One harness, so a new spec inherits the complete surface rather than
 * rediscovering which stub is missing by reading a stack trace from inside a
 * service it is not testing.
 */

export interface HarnessMediaRow {
  id: string;
  storage_path: string;
  thumb_path: string | null;
  caption: string | null;
  uploaded_by: string;
  media_type: 'photo' | 'video';
  created_at?: string;
}

export interface HarnessCommentRow {
  id: string;
  body: string | null;
  author_id: string;
  created_at: string;
  edited_at: string | null;
  deleted_at: string | null;
}

export interface HarnessReactionRow {
  emoji: string;
  user_id: string;
}

export interface HarnessOptions {
  media: HarnessMediaRow[];
  /** Which photo the route points at. Defaults to the first media row. */
  photoId?: string;
  comments?: HarnessCommentRow[];
  reactions?: HarnessReactionRow[];
  blockedIds?: ReadonlySet<string>;
  userId?: string;
  createdBy?: string;
  members?: { id: string; displayName: string; initials: string; color: string; role: 'owner' | 'admin' | 'member' }[];
  /** Makes the media list query fail, exercising the sequence fallback. */
  sequenceFails?: boolean;
  /**
   * The photo is deleted while a comment is being posted (F-288).
   *
   * `comments.media_id` is ON DELETE CASCADE, so the insert is ACCEPTED, the
   * delete commits, and the cascade takes the comment row. Modelling it needs
   * three things a static row list cannot express: the write returns an id, a
   * later read of comments does not contain it, **and the media row is gone
   * too** — because that is what caused the cascade. Leaving the photo in place
   * would test a state the database cannot produce.
   */
  photoDeletedDuringComment?: boolean;
}

export interface PhotoHarness {
  fixture: ComponentFixture<PhotoDetailComponent>;
  host: HTMLElement;
  /** Every table write the component attempted, in order. */
  writes: { table: string; op: string; payload?: unknown }[];
  /** Every `select` issued against a table, with the recorded `limit` if any. */
  reads: { table: string; limit: number | null }[];
  rpcCalls: { name: string; args: unknown }[];
  refreshCalls: string[];
  signAllCalls: string[][];
  /** Signed download URLs requested through storage (the Download action). */
  downloadCalls: { path: string; expiresIn: number; options: unknown }[];
  blockedIds: WritableSignal<ReadonlySet<string>>;
  /**
   * Where the component asked the router to go. The harness drives params
   * directly rather than through a real router, so this is how a spec observes
   * a navigation the component initiated (a swipe, an arrow key, the FAB).
   */
  navigateCalls: { path: unknown[]; extras: unknown }[];
  /** Push a new route param set, as a real navigation would. */
  navigateTo(photoId: string): Promise<void>;
  /**
   * Push the route change and render ONE frame, without waiting for the loads
   * it triggers. This is the window where `photo()` still holds the previous
   * photo while `activeIndex` already points at the new slide — the frame a
   * swipe would show as blank if the incoming slide had no still to fall back
   * on.
   */
  beginNavigation(photoId: string): void;
  settle(): Promise<void>;
}

export const HARNESS_ME = {
  id: 'me',
  displayName: 'Me',
  initials: 'ME',
  color: 'bg-indigo-700',
  role: 'member' as const,
};

export async function renderPhotoDetail(options: HarnessOptions): Promise<PhotoHarness> {
  const writes: PhotoHarness['writes'] = [];
  const reads: PhotoHarness['reads'] = [];
  const rpcCalls: PhotoHarness['rpcCalls'] = [];
  const refreshCalls: string[] = [];
  const signAllCalls: string[][] = [];
  const downloadCalls: PhotoHarness['downloadCalls'] = [];
  const comments = options.comments ?? [];
  const reactions = options.reactions ?? [];
  const userId = options.userId ?? 'me';
  const members = options.members ?? [HARNESS_ME];
  const startPhotoId = options.photoId ?? options.media[0]?.id ?? '';

  TestBed.resetTestingModule();

  /** The row the most recent comment insert produced, awaiting its RETURNING read. */
  let insertedComment: HarnessCommentRow | null = null;
  let insertedCommentCount = 0;

  function rowsFor(table: string): unknown[] {
    if (table === 'media') return options.media;
    if (table === 'comments') return comments;
    if (table === 'reactions') return reactions;
    return [];
  }

  function builder(table: string) {
    let singleId: string | null = null;
    let limit: number | null = null;
    let isSelect = false;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      select: () => {
        isSelect = true;
        return self;
      },
      eq: (column: string, value: unknown) => {
        if (column === 'id' && typeof value === 'string') {
          singleId = value;
        }
        return self;
      },
      order: () => self,
      limit: (value: number) => {
        limit = value;
        return self;
      },
      insert: (payload: unknown) => {
        writes.push({ table, op: 'insert', payload });
        // A real insert makes the row readable, both to this statement's own
        // RETURNING and to any later select. Before F-288 nothing here did
        // that, so `.select().single()` after an insert handed back whichever
        // row happened to be first — which passes for the wrong reason when
        // rows exist, and reports PGRST116 when they do not.
        if (table === 'comments') {
          const row = payload as { body: string; author_id: string };
          insertedComment = {
            id: `inserted-${++insertedCommentCount}`,
            body: row.body,
            author_id: row.author_id,
            created_at: new Date().toISOString(),
            edited_at: null,
            deleted_at: null,
          };
          // The cascade case: the write is accepted, the row never appears,
          // and the photo that caused it is gone from every later read.
          if (options.photoDeletedDuringComment) {
            options.media.length = 0;
          } else {
            comments.push(insertedComment);
          }
        }
        return self;
      },
      update: (payload: unknown) => {
        writes.push({ table, op: 'update', payload });
        return self;
      },
      delete: () => {
        writes.push({ table, op: 'delete' });
        return self;
      },
      single: () => {
        // An insert reads back its OWN row. Falling through to rowsFor()[0]
        // here is what made a vanished insert indistinguishable from a
        // successful one (F-288).
        if (insertedComment) {
          const inserted = insertedComment;
          insertedComment = null;
          return Promise.resolve({ data: inserted, error: null });
        }
        const rows = rowsFor(table) as { id: string }[];
        const row = singleId ? rows.find((candidate) => candidate.id === singleId) : rows[0];
        return Promise.resolve(
          row ? { data: row, error: null } : { data: null, error: { code: 'PGRST116' } },
        );
      },
      maybeSingle: () => Promise.resolve({ data: (rowsFor(table) as unknown[])[0] ?? null, error: null }),
      then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => {
        if (isSelect) {
          reads.push({ table, limit });
        }
        if (table === 'media' && options.sequenceFails && isSelect && !singleId) {
          return resolve({ data: null, error: { message: 'offline' } });
        }
        return resolve({ data: rowsFor(table), error: null });
      },
    };
    return self;
  }

  const paramMap = new BehaviorSubject(
    new Map([
      ['id', 'exp-1'],
      ['photoId', startPhotoId],
    ]) as never,
  );

  const blockedIds = signal<ReadonlySet<string>>(options.blockedIds ?? new Set());

  await TestBed.configureTestingModule({
    imports: [PhotoDetailComponent],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap } },
      {
        provide: ExperienceService,
        useValue: {
          getById: () => ({
            id: 'exp-1',
            name: 'Tahoe Trip 2026',
            createdBy: options.createdBy ?? 'me',
            members,
          }),
          load: () => Promise.resolve(),
          loadFailed: signal(false),
        },
      },
      { provide: AuthService, useValue: { userId: () => userId, profile: signal({ display_name: 'Me' }) } },
      { provide: BlocksService, useValue: blocksServiceStub({ blockedIds }) },
      {
        provide: SupabaseService,
        useValue: {
          client: {
            from: (table: string) => builder(table),
            rpc: (name: string, args: unknown) => {
              rpcCalls.push({ name, args });
              return Promise.resolve({ data: null, error: null });
            },
            storage: {
              from: () => ({
                createSignedUrl: (path: string, expiresIn: number, opts: unknown) => {
                  downloadCalls.push({ path, expiresIn, options: opts });
                  return Promise.resolve({ data: { signedUrl: `blob:download/${path}` }, error: null });
                },
                remove: () => Promise.resolve({ error: null }),
              }),
            },
          },
          rowGoneAt: signal(0),
        },
      },
      {
        provide: SignedUrlCache,
        useValue: {
          sign: (path: string) => Promise.resolve(`blob:${path}`),
          signAll: (paths: string[]) => {
            signAllCalls.push([...paths]);
            return Promise.resolve(paths.map((path) => `blob:${path}`));
          },
          refresh: (path: string) => {
            refreshCalls.push(path);
            return Promise.resolve(`blob:${path}?v=2`);
          },
          forget: () => undefined,
        },
      },
    ],
  }).compileComponents();

  const navigateCalls: PhotoHarness['navigateCalls'] = [];
  const router = TestBed.inject(Router);
  spyOn(router, 'navigate').and.callFake((path: unknown[], extras?: unknown) => {
    navigateCalls.push({ path, extras });
    return Promise.resolve(true);
  });

  const fixture = TestBed.createComponent(PhotoDetailComponent);

  async function settle(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  await settle();

  return {
    fixture,
    host: fixture.nativeElement as HTMLElement,
    writes,
    reads,
    rpcCalls,
    refreshCalls,
    signAllCalls,
    downloadCalls,
    blockedIds,
    navigateCalls,
    async navigateTo(photoId: string) {
      paramMap.next(
        new Map([
          ['id', 'exp-1'],
          ['photoId', photoId],
        ]) as never,
      );
      await settle();
    },
    beginNavigation(photoId: string) {
      paramMap.next(
        new Map([
          ['id', 'exp-1'],
          ['photoId', photoId],
        ]) as never,
      );
      fixture.detectChanges();
    },
    settle,
  };
}

/** A media row with sane defaults, so a spec states only what it cares about. */
export function mediaRow(id: string, overrides: Partial<HarnessMediaRow> = {}): HarnessMediaRow {
  return {
    id,
    storage_path: `exp-1/${id}.jpg`,
    thumb_path: `exp-1/${id}.thumb.jpg`,
    caption: null,
    uploaded_by: 'me',
    media_type: 'photo',
    created_at: '2026-08-15T12:00:00Z',
    ...overrides,
  };
}

export function commentRow(
  id: string,
  /** Null is a tombstone — the row a soft delete leaves behind. */
  body: string | null,
  overrides: Partial<HarnessCommentRow> = {},
): HarnessCommentRow {
  return {
    id,
    body,
    author_id: 'me',
    created_at: '2026-08-15T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    ...overrides,
  };
}

/** Click a button by aria-label or exact trimmed text. */
export function clickByLabel(host: HTMLElement, label: string): void {
  const target = Array.from(host.querySelectorAll('button')).find(
    (button) => button.getAttribute('aria-label') === label || button.textContent?.trim() === label,
  );
  if (!target) {
    throw new Error(`no button labelled "${label}"`);
  }
  (target as HTMLButtonElement).click();
}
