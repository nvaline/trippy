/**
 * Does *this* browser decode HEVC? (F-265)
 *
 * The question exists because trippy stores video exactly as recorded — no
 * transcode, for the reasons `video-poster.ts` gives — and an iPhone records
 * HEVC in a `.mov` by default. Safari decodes it; Chrome on most desktops and
 * many Android builds does not. So the same file is a video for some members of
 * a trip and a dead player for others.
 *
 * This is used to **word a message**, never to trigger one. The trigger is an
 * actual playback failure, because the alternative — warning on the `.mov`
 * extension — would cry wolf: "Most Compatible" in iOS Camera settings records
 * H.264 in a `.mov`, which plays everywhere. The extension narrows a diagnosis
 * we have already earned; it must not manufacture one.
 */

/**
 * `hvc1.1.6.L93.B0` — Main profile, level 3.1, the codec string an iPhone
 * recording actually reports.
 *
 * **Not the bare `hvc1` some references use, and this was measured rather than
 * reasoned about.** Chrome 151, 2026-08-11:
 *
 *   hvc1.1.6.L93.B0   MediaSource.isTypeSupported -> true    canPlayType "probably"
 *   hvc1              MediaSource.isTypeSupported -> false   canPlayType ""
 *
 * So a probe written with the bare string reports "this browser has no HEVC" on
 * a browser that plays HEVC perfectly — and the app would then blame a codec
 * for a failure that had some other cause, and send the uploader to change a
 * camera setting that was never the problem.
 *
 * That same run is a caution about the finding's own premise: **HEVC support in
 * Chrome is hardware-dependent, not absent.** This machine's Chrome decodes it.
 * The split is real but it is per-device, so "Chrome cannot play HEVC" is not a
 * safe thing to assume in either direction — which is exactly why the app asks
 * the browser in front of it instead of guessing from the user agent.
 */
const HEVC_MP4 = 'video/mp4; codecs="hvc1.1.6.L93.B0"';

let cached: boolean | null = null;

/**
 * Two probes, because they disagree about availability rather than about the
 * answer. `MediaSource.isTypeSupported` is the stricter and more accurate of
 * the two and is what F-265 named, but `MediaSource` is absent on some mobile
 * browsers; `canPlayType` is on every `<video>` ever shipped and returns a
 * three-state string where `''` is the only firm no.
 *
 * Memoised: the answer cannot change within a page life, and this is called
 * from a render path.
 */
export function browserDecodesHevc(): boolean {
  if (cached !== null) {
    return cached;
  }

  try {
    if (typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function') {
      cached = MediaSource.isTypeSupported(HEVC_MP4);
      return cached;
    }

    cached = document.createElement('video').canPlayType(HEVC_MP4) !== '';
    return cached;
  } catch {
    // A probe that throws tells us nothing. Answer "yes" so the caller gives
    // the generic message rather than confidently naming a codec — claiming a
    // specific cause we did not establish is the worse failure.
    cached = true;
    return cached;
  }
}

/** Test seam. The memo would otherwise carry one spec's answer into the next. */
export function resetHevcProbeForTesting(value: boolean | null = null): void {
  cached = value;
}

/**
 * Whether a stored object is the shape that carries HEVC. Extension-based on
 * purpose: `uploadOneVideo` writes `.mov` for `video/quicktime` and `.mp4`
 * otherwise, so the path is the only codec hint the client has without
 * downloading the file — and it is a hint, which is why it only ever refines
 * wording.
 */
export function isQuickTimePath(storagePath: string): boolean {
  return storagePath.toLowerCase().endsWith('.mov');
}
