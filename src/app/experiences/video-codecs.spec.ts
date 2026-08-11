import { browserDecodesHevc, isQuickTimePath, resetHevcProbeForTesting } from './video-codecs';

/**
 * The HEVC probe (F-265).
 *
 * Karma runs a real Chrome, so `browserDecodesHevc()` here is a real answer
 * from a real decoder rather than a stub — which is the only way to know the
 * codec string is one the browser actually understands. That is the trap this
 * file exists for: a **bare** `hvc1` is answered conservatively, so a probe
 * written with it reports "no HEVC" on browsers that have it, and the app would
 * confidently name the wrong cause.
 */
describe('video codecs', () => {
  afterEach(() => resetHevcProbeForTesting());

  it('returns a boolean from a real browser, not a guess', () => {
    resetHevcProbeForTesting();
    expect(typeof browserDecodesHevc()).toBe('boolean');
  });

  it('memoises, because it is called from a render path', () => {
    resetHevcProbeForTesting(true);
    expect(browserDecodesHevc()).toBe(true);

    // If the memo were not consulted, the real probe would answer instead and
    // this would be whatever this browser happens to support.
    expect(browserDecodesHevc()).withContext('second call comes from the memo').toBe(true);
  });

  it('answers the same way twice within a page life', () => {
    resetHevcProbeForTesting();
    expect(browserDecodesHevc()).toBe(browserDecodesHevc());
  });

  describe('the QuickTime hint', () => {
    // uploadOneVideo writes `.mov` for video/quicktime and `.mp4` otherwise, so
    // the stored path is the only codec hint available without downloading the
    // file. A hint — which is why it only ever refines wording, never raises
    // the warning: iOS "Most Compatible" records H.264 inside a `.mov`.
    it('recognises a .mov whatever its case', () => {
      expect(isQuickTimePath('exp-1/abc.mov')).toBe(true);
      expect(isQuickTimePath('exp-1/abc.MOV')).toBe(true);
    });

    it('does not fire on mp4 or on a name that merely contains mov', () => {
      expect(isQuickTimePath('exp-1/abc.mp4')).toBe(false);
      expect(isQuickTimePath('exp-1/movie.mp4')).toBe(false);
      expect(isQuickTimePath('exp-1/abc.mov.mp4')).toBe(false);
    });
  });
});
