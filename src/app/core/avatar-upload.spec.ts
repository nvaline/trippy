import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from './auth.service';
import { SupabaseService } from './supabase.service';
import { AVATAR, downscaleImage } from '../experiences/shared/image-downscale';
import { AVATAR_FIXTURE, avatarPhotoFile } from '../../testing/avatar-fixture';

/**
 * Avatars go through the downscaler (F-255/F-256, and the defect found while
 * measuring them).
 *
 * `uploadAvatar` stored whatever the user picked, raw, from the day it was
 * written. Measured on production 2026-08-11: one avatar at **1,655,807 bytes**
 * — 3.7× every photo in the product combined — rendering at 64 CSS pixels, out
 * of a PUBLIC bucket, so that size was paid again on every render against a
 * 5 GB/month egress allowance.
 *
 * What these assert is the **bytes handed to storage**, not that a function was
 * called. Those are different claims, and only the first one is the feature: a
 * spy proving `downscaleImage` ran would still pass if its result were
 * discarded and the original uploaded.
 */
describe('avatar upload', () => {
  let uploaded: { path: string; body: Blob | File; contentType: string } | null;
  let auth: AuthService;

  // The source photo is COMMITTED BYTES (src/testing/avatar-fixture.ts), not an
  // OffscreenCanvas encode — the same F-269 medicine that fixed the video
  // specs. Encoding at test time is the fragile half; decoding these bytes is
  // not, and the product still really decodes and re-encodes them.

  /**
   * Uploads, and on failure says WHY rather than leaving a bare TypeError.
   *
   * This spec flaked once on 2026-08-11 (F-269) on a change touching neither
   * avatars nor uploads, and the report was useless: `uploadAvatar` had thrown,
   * `uploaded` stayed null, and the assertion died dereferencing it. The message
   * named a null property, not a cause.
   *
   * So a failure now carries the three facts that would separate the candidates:
   * what was thrown, whether the browser could decode the fixture's own JPEG at
   * all, and how big that JPEG was. If the source decodes here but the upload
   * refused it, the suspect is `downscaleImage`; if the source does not decode
   * either, the fixture never produced a valid image and the product is
   * blameless. One occurrence with this in place should be enough to tell them
   * apart — which is the point, since one occurrence without it was not.
   */
  async function uploadOrExplain(file: File): Promise<void> {
    try {
      await auth.uploadAvatar(file);
    } catch (error) {
      let sourceDecodes: string;
      try {
        const bitmap = await createImageBitmap(file);
        sourceDecodes = `yes (${bitmap.width}x${bitmap.height})`;
        bitmap.close();
      } catch (decodeError) {
        sourceDecodes = `NO — ${decodeError}`;
      }
      fail(
        `uploadAvatar threw: ${error}
` +
          `  source ${file.size} bytes, type ${file.type}
` +
          `  does the source decode in this browser? ${sourceDecodes}`,
      );
    }
  }

  const SESSION = { user: { id: 'user-1', email: 'a@b.test' } } as never;

  beforeEach(async () => {
    uploaded = null;

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: SupabaseService,
          useValue: {
            rowGoneAt: signal(0),
            registerSessionLossHandler: () => undefined,
            createIsolatedClient: () => ({ auth: {} }),
            client: {
              auth: {
                // A real session, rather than poking the private signal: the
                // constructor's getSession() resolves on a later microtask and
                // would overwrite anything set synchronously here.
                getSession: () => Promise.resolve({ data: { session: SESSION } }),
                onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
              },
              // PostgREST-shaped: uploadAvatar writes the public URL back with
              // .update().eq().select().single(), and syncProfile reads with
              // .select().eq().single().
              from: () => ({
                select: () => ({
                  eq: () => ({
                    single: () =>
                      Promise.resolve({
                        data: { id: 'user-1', display_name: 'A', avatar_url: null, theme_preference: 'system' },
                        error: null,
                      }),
                  }),
                }),
                update: () => ({
                  eq: () => ({
                    select: () => ({
                      single: () =>
                        Promise.resolve({
                          data: { id: 'user-1', display_name: 'A', avatar_url: 'x', theme_preference: 'system' },
                          error: null,
                        }),
                    }),
                  }),
                }),
              }),
              storage: {
                from: () => ({
                  upload: (path: string, body: Blob | File, options: { contentType: string }) => {
                    uploaded = { path, body, contentType: options.contentType };
                    return Promise.resolve({ error: null });
                  },
                  getPublicUrl: () => ({ data: { publicUrl: 'https://example.test/avatar' } }),
                }),
              },
            },
          },
        },
      ],
    });

    auth = TestBed.inject(AuthService);
    // The constructor loads the session and then the profile; both must settle
    // before uploadAvatar can see a user id.
    await auth.ready;
  });

  it('the committed fixture is a genuine JPEG at its declared size', async () => {
    // The video fixtures were verified at capture time; this one is verified
    // on every run, which is cheaper than trusting a comment. If the base64
    // is ever corrupted, this names the fixture rather than letting the
    // downscale specs below fail blaming the product.
    const file = avatarPhotoFile();
    expect(file.size).toBe(AVATAR_FIXTURE.bytes);

    const bitmap = await createImageBitmap(file);
    expect(bitmap.width).toBe(AVATAR_FIXTURE.width);
    expect(bitmap.height).toBe(AVATAR_FIXTURE.height);
    bitmap.close();
  });

  it('stores far fewer bytes than the user chose', async () => {
    const original = avatarPhotoFile();

    await uploadOrExplain(original);

    expect(uploaded).not.toBeNull();
    // The claim that matters. The measured production avatar was 1.6 MB; this
    // asserts the stored object is a small fraction of its source rather than
    // asserting a fixed number, which would break on any encoder change.
    expect(uploaded!.body.size).toBeLessThan(original.size / 5);
    expect(uploaded!.body.size).toBeLessThan(120_000);
  });

  it('stores a JPEG regardless of what was uploaded', async () => {
    await uploadOrExplain(avatarPhotoFile());

    expect(uploaded!.contentType).toBe('image/jpeg');
  });

  it('produces an image within the avatar cap', async () => {
    await uploadOrExplain(avatarPhotoFile());

    const bitmap = await createImageBitmap(uploaded!.body);
    expect(Math.max(bitmap.width, bitmap.height)).toBe(AVATAR.maxEdge);
    bitmap.close();
  });

  it('refuses a file no browser can decode instead of storing it', async () => {
    // Storing it would "succeed" and leave every viewer a broken image — F-147's
    // shape. The media path refuses at exactly this point; so does this one now.
    const notAnImage = new File([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], 'x.jpg', { type: 'image/jpeg' });

    await expectAsync(auth.uploadAvatar(notAnImage)).toBeRejected();
    expect(uploaded).toBeNull();
  });

  it('still rejects an oversized file before doing any work', async () => {
    // The pre-existing 5 MB guard. Downscaling would shrink it anyway, but the
    // limit also bounds what the browser is asked to decode.
    const huge = new File([new Uint8Array(6 * 1024 * 1024)], 'huge.jpg', { type: 'image/jpeg' });

    await expectAsync(auth.uploadAvatar(huge)).toBeRejected();
    expect(uploaded).toBeNull();
  });

  it('the AVATAR spec covers the largest place an avatar renders', async () => {
    // `w-16` is 64 CSS px; 256 covers a 3× display with room over. If someone
    // shrinks this spec, that headroom is what they are spending.
    expect(AVATAR.maxEdge).toBeGreaterThanOrEqual(64 * 3);

    // And it genuinely produces something small — the whole point.
    const result = await downscaleImage(avatarPhotoFile(), AVATAR);
    expect(result.kind).toBe('encoded');
    if (result.kind === 'encoded') {
      expect(result.blob.size).toBeLessThan(120_000);
    }
  });
});
