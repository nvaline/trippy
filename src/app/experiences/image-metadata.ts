/**
 * When a photo was taken, read from its own EXIF.
 *
 * `media.taken_at` has existed since the table did and was never written, so
 * the "chronological" timeline has always been ordered by UPLOAD time (F-056):
 * a photo taken on Saturday and uploaded on Tuesday lands on Tuesday, under a
 * day header that is simply wrong.
 *
 * THIS MUST RUN BEFORE `downscaleImage`. That function re-encodes through a
 * canvas, and stripping EXIF — GPS included — is one of the three properties it
 * deliberately provides. Reading here and passing the value forward keeps that
 * true: the stored file carries nothing, and the only metadata that survives is
 * the single field we chose to keep. Nothing rides along by accident.
 *
 * Pure and dependency-free like `payment-links.ts` and `shopping-quantity.ts`,
 * so it is testable byte by byte without a TestBed and without encoding
 * anything at runtime (F-269).
 *
 * WHAT IT DELIBERATELY DOES NOT READ: GPS. Coordinates are a different category
 * of data — where a person was — shared with everyone on the trip, and the
 * decision on record (2026-08-26) is that capturing them is off unless a user
 * turns it on. The parser walks past them.
 */

/** JPEG only. Video is a different container, and HEIC is too. */
const JPEG_SOI = 0xffd8;
const APP1 = 0xffe1;
/** "Exif\0\0" — what distinguishes an EXIF APP1 from an XMP one. */
const EXIF_MARKER = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00];

const TAG_EXIF_IFD_POINTER = 0x8769;
const TAG_DATE_TIME_ORIGINAL = 0x9003;
/** EXIF 2.31+. Modern iPhones and Android write it; older files have none. */
const TAG_OFFSET_TIME_ORIGINAL = 0x9011;
const TYPE_ASCII = 2;

/**
 * The capture time, or null when the file does not say.
 *
 * Null is the normal case, not an error: screenshots, downloaded images, video,
 * HEIC, and anything re-encoded by another tool all arrive without it. Callers
 * fall back to the upload time, which is what every photo did before this
 * existed.
 */
export async function readTakenAt(source: Blob): Promise<Date | null> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await source.arrayBuffer());
  } catch {
    return null;
  }
  return takenAtFromBytes(bytes);
}

/** The pure half, so the parser can be tested without a Blob. */
export function takenAtFromBytes(bytes: Uint8Array): Date | null {
  const exif = findExifSegment(bytes);
  if (!exif) {
    return null;
  }

  const tiff = readTiff(bytes, exif.start, exif.end);
  if (!tiff) {
    return null;
  }

  const original = tiff.strings.get(TAG_DATE_TIME_ORIGINAL);
  if (!original) {
    return null;
  }

  return parseExifDate(original, tiff.strings.get(TAG_OFFSET_TIME_ORIGINAL) ?? null);
}

/** Walk the JPEG segments to the EXIF APP1 payload. */
function findExifSegment(bytes: Uint8Array): { start: number; end: number } | null {
  if (bytes.length < 4) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0) !== JPEG_SOI) {
    return null;
  }

  let offset = 2;
  // Bounded by the buffer, so a truncated or hostile file cannot spin here.
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    const marker = view.getUint16(offset);
    const length = view.getUint16(offset + 2);
    if (length < 2) {
      return null;
    }
    const payloadStart = offset + 4;
    const payloadEnd = offset + 2 + length;
    if (payloadEnd > bytes.length) {
      return null;
    }

    if (marker === APP1 && EXIF_MARKER.every((byte, i) => bytes[payloadStart + i] === byte)) {
      return { start: payloadStart + EXIF_MARKER.length, end: payloadEnd };
    }
    // Reaching image data means there was no EXIF segment to find.
    if (marker === 0xffda) {
      return null;
    }
    offset = payloadEnd;
  }
  return null;
}

/**
 * Read IFD0 and the Exif sub-IFD, collecting the ASCII tags we care about.
 *
 * Only ASCII values, and only the two tags above — this is not a general EXIF
 * reader, and it should not become one by accident.
 */
function readTiff(
  bytes: Uint8Array,
  start: number,
  end: number,
): { strings: Map<number, string> } | null {
  if (start + 8 > end) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const byteOrder = view.getUint16(start);
  // "II" little-endian or "MM" big-endian. Anything else is not TIFF.
  const little = byteOrder === 0x4949;
  if (!little && byteOrder !== 0x4d4d) {
    return null;
  }
  if (view.getUint16(start + 2, little) !== 0x2a) {
    return null;
  }

  const strings = new Map<number, string>();
  const ifd0 = start + view.getUint32(start + 4, little);
  const exifPointer = readIfd(view, bytes, start, end, ifd0, little, strings);
  if (exifPointer !== null) {
    readIfd(view, bytes, start, end, start + exifPointer, little, strings);
  }
  return { strings };
}

/** Returns the Exif sub-IFD pointer if this directory carries one. */
function readIfd(
  view: DataView,
  bytes: Uint8Array,
  tiffStart: number,
  end: number,
  ifdStart: number,
  little: boolean,
  strings: Map<number, string>,
): number | null {
  if (ifdStart + 2 > end || ifdStart < tiffStart) {
    return null;
  }
  const count = view.getUint16(ifdStart, little);
  let pointer: number | null = null;

  for (let i = 0; i < count; i++) {
    const entry = ifdStart + 2 + i * 12;
    if (entry + 12 > end) {
      return pointer;
    }
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const length = view.getUint32(entry + 4, little);

    if (tag === TAG_EXIF_IFD_POINTER) {
      pointer = view.getUint32(entry + 8, little);
      continue;
    }
    if (tag !== TAG_DATE_TIME_ORIGINAL && tag !== TAG_OFFSET_TIME_ORIGINAL) {
      continue;
    }
    if (type !== TYPE_ASCII || length === 0 || length > 64) {
      continue;
    }

    // ASCII values longer than four bytes live elsewhere and the entry holds an
    // offset; four or fewer sit inline. Both of ours are longer, but the check
    // is what keeps a malformed file from being read out of bounds.
    const valueAt = length > 4 ? tiffStart + view.getUint32(entry + 8, little) : entry + 8;
    if (valueAt < tiffStart || valueAt + length > end) {
      continue;
    }
    // Trailing NUL is part of the stored length.
    const raw = Array.from(bytes.subarray(valueAt, valueAt + length))
      .filter((byte) => byte !== 0)
      .map((byte) => String.fromCharCode(byte))
      .join('');
    strings.set(tag, raw.trim());
  }
  return pointer;
}

/**
 * "2026:08:15 14:32:07" plus an optional "+02:00" into a Date.
 *
 * THE TIMEZONE IS THE WHOLE DIFFICULTY. DateTimeOriginal carries no offset, so
 * the same string means different instants in different places — and since the
 * timeline groups by DAY, being wrong by hours moves a photo under the wrong
 * header. OffsetTimeOriginal is used when present; when it is not, the string
 * is read in the DEVICE's current zone, which is right whenever someone uploads
 * from the place they were shooting, and is the least-wrong guess otherwise.
 */
export function parseExifDate(original: string, offset: string | null): Date | null {
  const match = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(original.trim());
  if (!match) {
    return null;
  }
  const [, year, month, day, hour, minute, second] = match;

  // A camera with an unset clock writes zeroes; that is not a date.
  if (year === '0000' || month === '00' || day === '00') {
    return null;
  }

  const zone = offset && /^[+-]\d{2}:\d{2}$/.test(offset.trim()) ? offset.trim() : null;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${zone ?? ''}`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  // A clock far in the future is a broken camera, not a photo. The past is left
  // alone: scanned film and old libraries are legitimately decades old.
  const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
  return parsed.getTime() > tomorrow ? null : parsed;
}
