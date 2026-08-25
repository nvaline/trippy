import { DownscaleSpec, FULL_IMAGE, downscaleImage, fittedSize } from './image-downscale';

/**
 * Karma runs a real Chrome, so these exercise the actual `createImageBitmap` /
 * `OffscreenCanvas` path rather than a stub — which is the point: the reason
 * this module exists is that browser image handling has behaviour (EXIF
 * orientation, resampling, what it refuses to decode) that no fake reproduces.
 */
describe('image downscale', () => {
  /** A real JPEG of the given size, with content so it doesn't encode to nothing. */
  async function makeJpeg(width: number, height: number): Promise<Blob> {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, '#f0a020');
    gradient.addColorStop(1, '#204080');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.fillStyle = '#ffffff';
    for (let i = 0; i < 40; i++) {
      context.fillRect((i * 37) % width, (i * 53) % height, 9, 9);
    }
    return canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  }

  /**
   * Splices a minimal EXIF APP1 segment carrying only an Orientation tag into a
   * JPEG — the one thing a phone photo has that a canvas-produced JPEG doesn't.
   * Orientation 6 means "rotate 90° clockwise to display", which is how a
   * portrait iPhone photo is stored: landscape pixels plus a rotation tag.
   */
  // `Uint8Array<ArrayBuffer>` rather than a bare `Uint8Array`, which TypeScript
  // 5.9 (arriving with Angular 21) no longer accepts as a `BlobPart`. The type
  // is generic over its backing store now, and a `SharedArrayBuffer`-backed
  // view cannot go into a Blob — so the bare form is too wide. Everything here
  // is built from `new Uint8Array(length)`, which IS ArrayBuffer-backed, so
  // this narrows the signature to the truth rather than casting past the check.
  function withExifOrientation(jpeg: Uint8Array, orientation: number): Uint8Array<ArrayBuffer> {
    const tiff = new Uint8Array(26);
    const view = new DataView(tiff.buffer);
    tiff[0] = 0x49;
    tiff[1] = 0x49; // "II" — little-endian
    view.setUint16(2, 0x2a, true);
    view.setUint32(4, 8, true); // IFD0 begins at offset 8
    view.setUint16(8, 1, true); // exactly one entry
    view.setUint16(10, 0x0112, true); // tag: Orientation
    view.setUint16(12, 3, true); // type: SHORT
    view.setUint32(14, 1, true); // count
    view.setUint16(18, orientation, true); // the value itself, it fits inline
    view.setUint32(22, 0, true); // no next IFD

    const marker = new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0]); // "Exif\0\0"
    const app1 = new Uint8Array(4 + marker.length + tiff.length);
    app1[0] = 0xff;
    app1[1] = 0xe1; // APP1
    new DataView(app1.buffer).setUint16(2, 2 + marker.length + tiff.length, false); // big-endian length
    app1.set(marker, 4);
    app1.set(tiff, 4 + marker.length);

    // Straight after SOI, before everything else.
    const out = new Uint8Array(jpeg.length + app1.length);
    out.set(jpeg.subarray(0, 2), 0);
    out.set(app1, 2);
    out.set(jpeg.subarray(2), 2 + app1.length);
    return out;
  }

  async function bytesOf(blob: Blob): Promise<Uint8Array<ArrayBuffer>> {
    return new Uint8Array(await blob.arrayBuffer());
  }

  /** Whether the bytes contain the ASCII marker "Exif". */
  function containsExifMarker(bytes: Uint8Array): boolean {
    const needle = [0x45, 0x78, 0x69, 0x66];
    return bytes.some((_, i) => needle.every((byte, k) => bytes[i + k] === byte));
  }

  async function dimensionsOf(blob: Blob): Promise<{ width: number; height: number }> {
    const bitmap = await createImageBitmap(blob);
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  }

  describe('fittedSize', () => {
    it('scales the longest edge down to the cap, preserving aspect ratio', () => {
      expect(fittedSize(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    });

    it('caps the longest edge when the image is portrait', () => {
      expect(fittedSize(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    });

    it('leaves an image already within the cap alone', () => {
      expect(fittedSize(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    });

    it('leaves an image exactly at the cap alone', () => {
      expect(fittedSize(1600, 900, 1600)).toEqual({ width: 1600, height: 900 });
    });

    it('never produces a zero edge, however extreme the aspect ratio', () => {
      // 20000×3 at cap 1600 scales the short edge to 0.24 — a canvas of height
      // 0 throws, so it clamps to 1.
      expect(fittedSize(20000, 3, 1600)).toEqual({ width: 1600, height: 1 });
    });
  });

  describe('downscaleImage', () => {
    // Every spec in this block runs a REAL createImageBitmap + canvas encode —
    // the one media suite F-269 leaves encoding at runtime, deliberately,
    // because it is the encoder under test. That makes it the last spec here
    // that can time out on a loaded CI runner: seed 55430 tripped the EXIF case
    // at the 5s Jasmine default on 2026-08-25 CI, and passed on replay locally
    // (environmental, not order-dependent). F-269 handled the video half the
    // same way — a generous ceiling costs nothing when the work is milliseconds
    // and only ever matters under load. Saved and restored so a raised global
    // cannot leak into another suite under random order and mask a real hang.
    let originalTimeout: number;
    beforeEach(() => {
      originalTimeout = jasmine.DEFAULT_TIMEOUT_INTERVAL;
      jasmine.DEFAULT_TIMEOUT_INTERVAL = 20000;
    });
    afterEach(() => {
      jasmine.DEFAULT_TIMEOUT_INTERVAL = originalTimeout;
    });

    it('resizes a phone-sized photo to the cap and re-encodes it as JPEG', async () => {
      const result = await downscaleImage(await makeJpeg(4032, 3024), FULL_IMAGE);

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      expect({ width: result.width, height: result.height }).toEqual({ width: 1600, height: 1200 });
      expect(result.blob.type).toBe('image/jpeg');
      await expectAsync(dimensionsOf(result.blob)).toBeResolvedTo({ width: 1600, height: 1200 });
    });

    it('makes a large photo dramatically smaller', async () => {
      const source = await makeJpeg(4032, 3024);
      const result = await downscaleImage(source, FULL_IMAGE);

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      expect(result.blob.size).toBeLessThan(source.size / 2);
    });

    it('re-encodes an image already within the cap instead of passing it through', async () => {
      // Not a no-op on purpose: the re-encode is what bakes in EXIF
      // orientation and strips EXIF/GPS, and those matter for small images too.
      const result = await downscaleImage(await makeJpeg(800, 600), FULL_IMAGE);

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      expect({ width: result.width, height: result.height }).toEqual({ width: 800, height: 600 });
      expect(result.blob.type).toBe('image/jpeg');
    });

    it('reports a blob the browser cannot decode rather than throwing', async () => {
      // Stands in for HEIC outside Safari, and for a corrupt upload: today both
      // upload "successfully" and render as a broken image (F-147).
      const notAnImage = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])], { type: 'image/jpeg' });

      expect((await downscaleImage(notAnImage, FULL_IMAGE)).kind).toBe('undecodable');
    });

    it('honours a lower quality setting by producing a smaller file', async () => {
      const source = await makeJpeg(2400, 1800);
      const high: DownscaleSpec = { maxEdge: 1600, quality: 0.9 };
      const low: DownscaleSpec = { maxEdge: 1600, quality: 0.5 };

      const [encodedHigh, encodedLow] = await Promise.all([
        downscaleImage(source, high),
        downscaleImage(source, low),
      ]);

      expect(encodedHigh.kind).toBe('encoded');
      expect(encodedLow.kind).toBe('encoded');
      if (encodedHigh.kind !== 'encoded' || encodedLow.kind !== 'encoded') {
        return;
      }
      expect(encodedLow.blob.size).toBeLessThan(encodedHigh.blob.size);
    });

    it('bakes in EXIF rotation, so a portrait phone photo is not stored sideways', async () => {
      // Stored landscape with "rotate 90° CW" — the shape of every portrait
      // iPhone photo. The `<img>` tag rendering the timeline honours that tag,
      // so if the re-encode ignored it, every portrait upload would come out
      // rotated: a regression worse than the storage cost being fixed.
      const canvas = new OffscreenCanvas(600, 800);
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#f0a020';
      context.fillRect(0, 0, 600, 800);
      context.fillStyle = '#204080';
      context.fillRect(0, 0, 600, 80); // a band along the stored TOP edge
      const tagged = new Blob([withExifOrientation(await bytesOf(await canvas.convertToBlob({ type: 'image/jpeg' })), 6)], {
        type: 'image/jpeg',
      });

      const result = await downscaleImage(tagged, { maxEdge: 400, quality: 0.9 });

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      // 600×800 stored, rotated 90° => 800×600 as displayed, capped to 400×300.
      expect({ width: result.width, height: result.height }).toEqual({ width: 400, height: 300 });

      // And the band moved: a top edge rotated 90° clockwise becomes the right edge.
      const painted = new OffscreenCanvas(result.width, result.height);
      const paintedContext = painted.getContext('2d')!;
      paintedContext.drawImage(await createImageBitmap(result.blob), 0, 0);
      const pixels = paintedContext.getImageData(0, 0, result.width, result.height).data;
      const blueness = (x: number, y: number) => {
        const i = (y * result.width + x) * 4;
        return pixels[i + 2]! - pixels[i]!; // blue minus red: strongly positive only for #204080
      };
      expect(blueness(result.width - 4, 4)).toBeGreaterThan(50);
      expect(blueness(4, 4)).toBeLessThan(0);
    });

    it('strips EXIF, so photo GPS coordinates never reach storage', async () => {
      const canvas = new OffscreenCanvas(500, 500);
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#336699';
      context.fillRect(0, 0, 500, 500);
      const tagged = new Blob([withExifOrientation(await bytesOf(await canvas.convertToBlob({ type: 'image/jpeg' })), 1)], {
        type: 'image/jpeg',
      });

      expect(containsExifMarker(await bytesOf(tagged))).toBeTrue();

      const result = await downscaleImage(tagged, FULL_IMAGE);

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      expect(containsExifMarker(await bytesOf(result.blob))).toBeFalse();
    });

    it('uses the configured cap, not a hard-coded one', async () => {
      const result = await downscaleImage(await makeJpeg(2000, 1000), { maxEdge: 400, quality: 0.75 });

      expect(result.kind).toBe('encoded');
      if (result.kind !== 'encoded') {
        return;
      }
      expect({ width: result.width, height: result.height }).toEqual({ width: 400, height: 200 });
    });
  });
});
