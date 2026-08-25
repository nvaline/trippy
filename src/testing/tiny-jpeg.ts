/**
 * A real, decodable 32x32 JPEG -- committed as bytes, never encoded at runtime.
 *
 * ## Why (F-269)
 *
 * Three specs needed only "an image a browser can decode" and each drew and
 * ENCODED one per run. Encoding is the fragile half: it is what made both video
 * specs flake, on two different machines, and it is the class
 * `avatar-fixture.ts` was created to remove from the avatar specs. Decoding is
 * not fragile -- baseline JPEG has a software path in every Chrome on every
 * platform.
 *
 * Use this wherever a spec needs a valid image and does not care what it shows.
 * If a spec asserts on DIMENSIONS or on how well the bytes compress, it wants
 * `avatar-fixture.ts` instead; if it is testing the encoder itself, it wants a
 * real encode and `scripts/spec-media-encoding.test.mjs` records the exemption.
 *
 * Regenerate with `scripts/gen-tiny-jpeg-fixture.ps1`.
 */

const TINY_JPEG_CHUNKS = [
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAQCAwMDAgQDAwMEBAQEBQkGBQUFBQsICAYJDQsNDQ0LDAwOEBQRDg8TDwwMEhgSExUW',
  'FxcXDhEZGxkWGhQWFxb/2wBDAQQEBAUFBQoGBgoWDwwPFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYW',
  'FhYWFhYWFhb/wAARCAAgACADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUF',
  'BAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVW',
  'V1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi',
  '4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC',
  'AxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVm',
  'Z2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq',
  '8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD4/r6sor5Tr6P/AJFH9/n+Vrff3Pnf+Rt/c5Pne/3dgr6sor5To/5FH9/n+Vrff3D/AJG3',
  '9zk+d7/d2CvqyivlOj/kUf3+f5Wt9/cP+Rt/c5Pne/3dgr6sor5To/5FH9/n+Vrff3D/AJG39zk+d7/d2P/Z',
];

export const TINY_JPEG = { width: 32, height: 32, bytes: 738 };

/** The committed JPEG as a File. */
export function tinyJpegFile(name = 'tiny.jpg'): File {
  const raw = atob(TINY_JPEG_CHUNKS.join(''));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return new File([bytes], name, { type: 'image/jpeg' });
}