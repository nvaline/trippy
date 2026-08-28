import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ExperienceService } from './experience.service';
import { SupabaseService } from '../core/supabase.service';
import { SignedUrlCache } from '../experiences/shared/signed-url-cache';
import { AuthService } from '../core/auth.service';
import { tinyJpegFile } from '../../testing/tiny-jpeg';

/**
 * `ExperienceService.setCoverFromFile` — the three steps behind "add a cover
 * photo while creating a trip", against a stubbed PostgREST/Storage client.
 *
 * The order is forced by the schema and is the whole reason this is a method
 * rather than three calls at a call site: the objects must exist before a
 * `media` row can name them, and the row must exist before
 * `set_experience_cover` will accept its id — that RPC checks the media belongs
 * to this experience, which is the clause stopping a cover from reading across
 * a trip boundary (F-086).
 *
 * Each step is given its own failure case, because they fail differently and
 * the caller can only tell the user something useful if `false` really means
 * "no cover", not "probably no cover".
 */
describe('ExperienceService.setCoverFromFile', () => {
  let service: ExperienceService;
  let uploads: string[];
  let inserted: Record<string, unknown>[];
  let rpcCalls: { name: string; args: Record<string, unknown> }[];

  let uploadFails: boolean;
  let insertFails: boolean;
  let rpcFails: boolean;
  let signedIn: boolean;

  /**
   * A real, decodable JPEG — COMMITTED BYTES, never encoded here (F-269).
   *
   * This drew and encoded one per run. Encoding is the fragile half: it is
   * what made both video specs flake on two different machines, and the class
   * `avatar-fixture.ts` was created to remove. Nothing here asserts on the
   * picture, only that a browser can decode it, so committed bytes are
   * strictly better. `scripts/spec-media-encoding.test.mjs` keeps it that way.
   */
  async function realImage(): Promise<File> {
    return tinyJpegFile('cover.jpg');
  }

  beforeEach(() => {
    uploads = [];
    inserted = [];
    rpcCalls = [];
    uploadFails = false;
    insertFails = false;
    rpcFails = false;
    signedIn = true;

    const client = {
      auth: {
        getUser: () => Promise.resolve({ data: { user: signedIn ? { id: 'me' } : null } }),
      },
      storage: {
        from: () => ({
          upload: (path: string) => {
            if (uploadFails) {
              return Promise.resolve({ error: { message: 'storage said no' } });
            }
            uploads.push(path);
            return Promise.resolve({ error: null });
          },
        }),
      },
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserted.push(row);
          return {
            select: () => ({
              single: () =>
                Promise.resolve(
                  insertFails ? { data: null, error: { message: 'rls' } } : { data: { id: 'media-1' }, error: null },
                ),
            }),
          };
        },
      }),
      rpc: (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args });
        return Promise.resolve({ error: rpcFails ? { message: 'not the creator' } : null });
      },
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: SupabaseService, useValue: { client } },
        { provide: SignedUrlCache, useValue: { signMany: () => Promise.resolve(new Map()) } },
        // ExperienceService calls clearOnUserChange, which injects AuthService.
        // Stubbed rather than left to construct the real one: that reaches a
        // real Supabase client, whose timers hang every whenStable() in the
        // run — measured, as a disconnected runner rather than a failure.
        { provide: AuthService, useValue: { userId: signal<string | null>('me') } },
      ],
    });
    service = TestBed.inject(ExperienceService);
  });

  it('uploads, writes the media row, then points the cover at it', async () => {
    const ok = await service.setCoverFromFile('exp-1', await realImage());

    expect(ok).toBeTrue();
    // Full-size and thumbnail, both namespaced under the experience — the
    // prefix the storage policies and the delete sweep both key on.
    expect(uploads.length).toBe(2);
    expect(uploads.every((path) => path.startsWith('exp-1/'))).toBeTrue();
    expect(uploads.some((path) => path.endsWith('.thumb.jpg'))).toBeTrue();

    expect(inserted).toEqual([
      {
        experience_id: 'exp-1',
        uploaded_by: 'me',
        storage_path: uploads.find((p) => !p.endsWith('.thumb.jpg'))!,
        thumb_path: uploads.find((p) => p.endsWith('.thumb.jpg'))!,
        media_type: 'photo',
      },
    ]);

    expect(rpcCalls).toEqual([
      { name: 'set_experience_cover', args: { p_experience_id: 'exp-1', p_media_id: 'media-1' } },
    ]);
  });

  it('writes no row when the upload failed', async () => {
    uploadFails = true;

    expect(await service.setCoverFromFile('exp-1', await realImage())).toBeFalse();
    // A row naming an object that is not there would render as a permanently
    // broken tile on the timeline, which is worse than no cover.
    expect(inserted).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it('does not set a cover when the media row failed', async () => {
    insertFails = true;

    expect(await service.setCoverFromFile('exp-1', await realImage())).toBeFalse();
    expect(rpcCalls).withContext('a cover must name a row that exists').toEqual([]);
  });

  it('reports failure when the cover RPC refuses', async () => {
    rpcFails = true;

    // The least costly of the three: the photo is on the timeline and the
    // cover can be set from it in two taps — but the caller must not claim
    // a cover was set.
    expect(await service.setCoverFromFile('exp-1', await realImage())).toBeFalse();
    expect(inserted.length).toBe(1);
  });

  it('refuses when nobody is signed in, before spending any bandwidth', async () => {
    signedIn = false;

    expect(await service.setCoverFromFile('exp-1', await realImage())).toBeFalse();
    expect(uploads).toEqual([]);
  });

  it('refuses a file this browser cannot decode', async () => {
    const broken = new File([new Uint8Array([9, 9, 9])], 'broken.jpg', { type: 'image/jpeg' });

    expect(await service.setCoverFromFile('exp-1', broken)).toBeFalse();
    expect(uploads).withContext('the decode gate runs before the wire (F-147)').toEqual([]);
  });
});
