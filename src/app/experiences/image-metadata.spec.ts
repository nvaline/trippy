import { parseExifDate, takenAtFromBytes } from './image-metadata';

/**
 * The EXIF capture-time reader, tested byte by byte.
 *
 * Fixtures are BUILT rather than encoded: no canvas, no `convertToBlob`, so
 * this file needs none of F-269's exemption and cannot become slow or flaky on
 * a loaded runner. The writer below is the one already in
 * `image-downscale.spec.ts` for orientation, extended to write the two tags
 * this parser reads.
 *
 * What is really being pinned: that a photo with no EXIF returns **null**
 * rather than a wrong date. Null is the ordinary case — screenshots, video,
 * HEIC, anything re-encoded — and callers fall back to upload time, which is
 * what every photo did before this existed. A parser that guessed would move
 * photos under the wrong day header, which is worse than not knowing.
 */
describe('image metadata — capture time', () => {
  /** A minimal JPEG: SOI, optional APP1, then SOS and EOI. */
  function jpeg(app1: Uint8Array | null): Uint8Array {
    const tail = new Uint8Array([0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
    const out = new Uint8Array(2 + (app1?.length ?? 0) + tail.length);
    out[0] = 0xff;
    out[1] = 0xd8;
    let at = 2;
    if (app1) {
      out.set(app1, at);
      at += app1.length;
    }
    out.set(tail, at);
    return out;
  }

  /**
   * An EXIF APP1 carrying DateTimeOriginal, and optionally OffsetTimeOriginal,
   * in a proper IFD0 → Exif sub-IFD structure.
   *
   * Little-endian, because that is what phones write.
   */
  function exifApp1(original: string | null, offset: string | null): Uint8Array {
    const values: { tag: number; text: string }[] = [];
    if (original !== null) values.push({ tag: 0x9003, text: `${original}\0` });
    if (offset !== null) values.push({ tag: 0x9011, text: `${offset}\0` });

    // IFD0: one entry, the pointer to the Exif sub-IFD.
    const ifd0Size = 2 + 12 + 4;
    const subIfdSize = 2 + values.length * 12 + 4;
    const ifd0At = 8;
    const subIfdAt = ifd0At + ifd0Size;
    const dataAt = subIfdAt + subIfdSize;
    const dataBytes: number[] = [];
    const placed = values.map((value) => {
      const at = dataAt + dataBytes.length;
      for (const char of value.text) dataBytes.push(char.charCodeAt(0));
      return { ...value, at };
    });

    const tiff = new Uint8Array(dataAt + dataBytes.length);
    const view = new DataView(tiff.buffer);
    tiff[0] = 0x49;
    tiff[1] = 0x49; // "II"
    view.setUint16(2, 0x2a, true);
    view.setUint32(4, ifd0At, true);

    view.setUint16(ifd0At, 1, true);
    view.setUint16(ifd0At + 2, 0x8769, true); // Exif IFD pointer
    view.setUint16(ifd0At + 4, 4, true); // LONG
    view.setUint32(ifd0At + 6, 1, true);
    view.setUint32(ifd0At + 10, subIfdAt, true);
    view.setUint32(ifd0At + 14, 0, true); // no next IFD

    view.setUint16(subIfdAt, placed.length, true);
    placed.forEach((value, i) => {
      const entry = subIfdAt + 2 + i * 12;
      view.setUint16(entry, value.tag, true);
      view.setUint16(entry + 2, 2, true); // ASCII
      view.setUint32(entry + 4, value.text.length, true);
      view.setUint32(entry + 8, value.at, true);
    });
    view.setUint32(subIfdAt + 2 + placed.length * 12, 0, true);
    tiff.set(new Uint8Array(dataBytes), dataAt);

    const marker = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
    const app1 = new Uint8Array(4 + marker.length + tiff.length);
    app1[0] = 0xff;
    app1[1] = 0xe1;
    new DataView(app1.buffer).setUint16(2, 2 + marker.length + tiff.length, false);
    app1.set(marker, 4);
    app1.set(tiff, 4 + marker.length);
    return app1;
  }

  it('reads the capture time a phone wrote', () => {
    const taken = takenAtFromBytes(jpeg(exifApp1('2026:08:15 14:32:07', '+02:00')));
    // The offset is honoured, so this is an instant rather than a wall clock.
    expect(taken?.toISOString()).toBe('2026-08-15T12:32:07.000Z');
  });

  it('falls back to the device zone when the file carries no offset', () => {
    // Older cameras write no OffsetTimeOriginal. Read in the device's zone,
    // which is right whenever someone uploads from where they were shooting.
    const taken = takenAtFromBytes(jpeg(exifApp1('2026:08:15 14:32:07', null)));
    const expected = new Date(2026, 7, 15, 14, 32, 7);
    expect(taken?.getTime()).toBe(expected.getTime());
  });

  it('returns null for a JPEG with no EXIF at all', () => {
    // The ordinary case, not a failure: the caller falls back to upload time.
    expect(takenAtFromBytes(jpeg(null))).toBeNull();
  });

  it('returns null for something that is not a JPEG', () => {
    // Video and HEIC arrive here and must simply not be understood.
    expect(takenAtFromBytes(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]))).toBeNull();
  });

  it('returns null when EXIF exists but carries no capture time', () => {
    expect(takenAtFromBytes(jpeg(exifApp1(null, '+02:00')))).toBeNull();
  });

  it('survives a truncated file without hanging or throwing', () => {
    // The segment walk is bounded by the buffer; a hostile or half-uploaded
    // file must not spin or read past the end.
    //
    // Cutting the TAIL is deliberately not asserted to be null: EXIF lives near
    // the start, so a file missing only its trailing bytes still has a complete,
    // readable APP1 and parsing it is correct. The first version of this spec
    // demanded null there and failed — the expectation was wrong, not the
    // parser.
    const full = jpeg(exifApp1('2026:08:15 14:32:07', null));

    for (const cut of [2, 6, 12, 20]) {
      expect(() => takenAtFromBytes(full.subarray(0, cut))).withContext(`cut ${cut}`).not.toThrow();
      expect(takenAtFromBytes(full.subarray(0, cut)))
        .withContext(`cut ${cut} leaves the EXIF segment incomplete`)
        .toBeNull();
    }

    expect(() => takenAtFromBytes(full.subarray(0, full.length - 4))).not.toThrow();
  });

  it('refuses a camera clock that was never set', () => {
    expect(parseExifDate('0000:00:00 00:00:00', null)).toBeNull();
  });

  it('refuses a date in the future, which is a broken clock rather than a photo', () => {
    const nextYear = new Date().getFullYear() + 1;
    expect(parseExifDate(`${nextYear}:01:01 12:00:00`, null)).toBeNull();
  });

  it('keeps dates far in the past, which are legitimately old photos', () => {
    // Scanned film and old libraries. Only the future is suspicious.
    expect(parseExifDate('1994:07:02 09:15:00', '+00:00')?.getUTCFullYear()).toBe(1994);
  });

  it('ignores an offset that is not one', () => {
    // A malformed tag must not poison the date; drop the offset, keep the time.
    const taken = parseExifDate('2026:08:15 14:32:07', 'nonsense');
    expect(taken?.getTime()).toBe(new Date(2026, 7, 15, 14, 32, 7).getTime());
  });

  it('refuses a malformed date string outright', () => {
    for (const bad of ['', 'yesterday', '2026-08-15', '2026:08:15']) {
      expect(parseExifDate(bad, null)).withContext(bad).toBeNull();
    }
  });
});
