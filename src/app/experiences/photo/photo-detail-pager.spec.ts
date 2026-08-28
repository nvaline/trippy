import {
  PhotoHarness,
  clickByLabel,
  mediaRow,
  renderPhotoDetail,
} from '../../../testing/photo-detail-harness';

/**
 * The viewer's pager (design 1i): the sequence it walks, the position it
 * reports, and the two per-photo budgets a multi-slide viewer needs.
 *
 * **This file is the only thing holding the per-slide repair line.**
 * `scripts/signed-url-ttl.test.mjs` is satisfied by a single
 * `(error)="…repair…"` match anywhere in the template, so a slide added later
 * without that binding passes every static check while showing an image that
 * breaks the moment its signed URL expires. The assertion below fires `error`
 * on *every* rendered image and counts the repairs.
 *
 * The keyboard tests cover a path with no coverage at all before this: the old
 * screen navigated by `<a routerLink>` chevrons, and replacing them with a
 * gesture would have removed keyboard navigation with nothing turning red —
 * pointer bindings are invisible to the accessibility lint rules.
 */
describe('photo detail — the pager', () => {
  let harness: PhotoHarness;

  /** Four photos, newest first; the second is from a blocked uploader. */
  const fourPhotos = [
    mediaRow('photo-1'),
    mediaRow('photo-2', { uploaded_by: 'blocked-user' }),
    mediaRow('photo-3'),
    mediaRow('photo-4'),
  ];

  const slideImages = () => Array.from(harness.host.querySelectorAll('img')) as HTMLImageElement[];
  const subtitle = () => harness.host.textContent ?? '';

  function chevronHref(label: string): string | null {
    const link = harness.host.querySelector(`a[aria-label="${label}"]`);
    return link?.getAttribute('href') ?? null;
  }

  it('counts the position after the block filter', async () => {
    harness = await renderPhotoDetail({
      media: fourPhotos,
      photoId: 'photo-3',
      blockedIds: new Set(['blocked-user']),
    });

    // photo-2 is filtered out, so photo-3 is the second of three — never
    // "3 of 4", which would count a photo the viewer will never show.
    expect(subtitle()).toContain('2 of 3');
    expect(subtitle()).not.toContain('of 4');
  });

  it('never offers a blocked uploader as the next or previous photo', async () => {
    harness = await renderPhotoDetail({
      media: fourPhotos,
      photoId: 'photo-1',
      blockedIds: new Set(['blocked-user']),
    });

    // Before the sequence was block-filtered, Next walked straight into the
    // blocked photo and landed on the "someone you've blocked" dead end.
    expect(chevronHref('Next photo')).toContain('photo-3');
    expect(chevronHref('Next photo')).not.toContain('photo-2');
  });

  /** Four unblocked photos, so the active index is plain arithmetic. */
  const plainPhotos = [mediaRow('photo-1'), mediaRow('photo-2'), mediaRow('photo-3'), mediaRow('photo-4')];

  const pagerTrack = () => harness.host.querySelector('.snap-y') as HTMLElement;

  it('opens parked on the photo that was tapped, not the top of the sequence', async () => {
    // The reported bug: tapping any photo but the newest opened a viewer that
    // never showed anything. The pager mounts every slide and scrolls to the
    // active one, and the COLD path never scrolled — syncPagerToActive was
    // called from the warm path and from collapsing the sheet, and nowhere
    // else. So the track sat at slide 0 while photo() held the tapped photo.
    //
    // Slide 0 then renders nothing at all: it is not the active slide, so it
    // needs a preloaded still, and the preloader only signs active-1, active
    // and active+1. Measured before the fix: scrollTop 0 against a 429px
    // track, with images for photos 2, 3 and 4 only.
    harness = await renderPhotoDetail({ media: plainPhotos, photoId: 'photo-3' });

    const track = pagerTrack();
    expect(track.clientHeight)
      .withContext('a zero-height track would make the assertion below vacuous')
      .toBeGreaterThan(0);
    expect(track.scrollTop)
      .withContext('the viewer opened on a slide that renders nothing')
      .toBe(2 * track.clientHeight);
  });

  it('opens without scrolling when the newest photo is the one tapped', async () => {
    // The case that always worked, and the reason the bug read as "only the
    // hero opens": index 0 needs no scroll. Kept so a fix cannot pass by
    // scrolling unconditionally.
    harness = await renderPhotoDetail({ media: plainPhotos, photoId: 'photo-1' });

    expect(pagerTrack().scrollTop).toBe(0);
  });

  it('renders an image for the active slide and its neighbours only', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    // Four slides exist; only the active one and its two neighbours carry a
    // still. Mounting every photo in the trip would download a whole album to
    // look at one picture.
    expect(slideImages().length).toBe(3);
  });

  it('never shows a blank frame while the next photo is still loading', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-2' });

    // The frame between the route changing and loadPhoto() resolving: photo()
    // still holds photo-2 while the pager has already moved to photo-3. The
    // incoming slide has to fall back to the still it was showing as a
    // neighbour a moment ago — the same signed URL, so the browser has it.
    harness.beginNavigation('photo-3');

    const sources = (Array.from(harness.host.querySelectorAll('img')) as HTMLImageElement[]).map((img) =>
      img.getAttribute('src'),
    );
    expect(sources.some((src) => src?.includes('photo-3')))
      .withContext('the incoming slide rendered nothing at all')
      .toBeTrue();

    await harness.settle();
  });

  it('carries only one neighbour at the start of the sequence', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-1' });

    expect(slideImages().length).toBe(2);
  });

  it('every rendered image repairs its own signed URL', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    const images = slideImages();
    expect(images.length).toBeGreaterThan(1);
    for (const image of images) {
      image.dispatchEvent(new Event('error'));
    }
    await harness.settle();

    // One repair per distinct media row — the static guard cannot see this,
    // because it is satisfied by one binding anywhere in the file.
    const repaired = new Set(harness.refreshCalls);
    expect(repaired.size).toBeGreaterThanOrEqual(images.length);
  });

  it('spends one repair per photo, not one per visit', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    const [first] = slideImages();
    first.dispatchEvent(new Event('error'));
    await harness.settle();
    const afterFirst = harness.refreshCalls.length;

    first.dispatchEvent(new Event('error'));
    first.dispatchEvent(new Event('error'));
    await harness.settle();

    expect(harness.refreshCalls.length)
      .withContext('a second failure on the same row spends nothing more')
      .toBe(afterFirst);
  });

  it('does not carry the unplayable verdict to the next video', async () => {
    harness = await renderPhotoDetail({
      media: [
        mediaRow('video-1', { media_type: 'video', storage_path: 'exp-1/video-1.mov' }),
        mediaRow('video-2', { media_type: 'video', storage_path: 'exp-1/video-2.mov' }),
      ],
      photoId: 'video-1',
    });

    const video = harness.host.querySelector('video')!;
    video.dispatchEvent(new Event('error'));
    await harness.settle();
    video.dispatchEvent(new Event('error'));
    await harness.settle();
    expect(harness.host.textContent).toMatch(/can.?t play/i);

    await harness.navigateTo('video-2');

    // A single component-wide boolean made this verdict follow the user.
    expect(harness.host.textContent).not.toMatch(/can.?t play/i);
    expect(harness.host.querySelector('video')).not.toBeNull();
  });

  it('moves between photos with the vertical arrow keys, matching the axis', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    await harness.settle();
    expect(harness.navigateCalls.at(-1)!.path).toEqual(['/experiences', 'exp-1', 'photos', 'photo-4']);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    await harness.settle();
    expect(harness.navigateCalls.at(-1)!.path).toEqual(['/experiences', 'exp-1', 'photos', 'photo-2']);
  });

  it('keeps the horizontal arrows working as aliases', async () => {
    // Kept rather than retired when the pager turned vertical: they are a
    // working path, and removing one costs a user something while gaining
    // nothing.
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await harness.settle();
    expect(harness.navigateCalls.at(-1)!.path).toEqual(['/experiences', 'exp-1', 'photos', 'photo-4']);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await harness.settle();
    expect(harness.navigateCalls.at(-1)!.path).toEqual(['/experiences', 'exp-1', 'photos', 'photo-2']);
  });

  it('stops the vertical arrows also scrolling the track natively', async () => {
    // The pager IS a vertical scroll container now, so Up/Down would move it
    // on their own as well as through the handler — one press, two slides.
    // preventDefault is the only thing standing between those two.
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    window.dispatchEvent(event);
    await harness.settle();

    expect(event.defaultPrevented).toBeTrue();
  });

  it('replaces history rather than stacking one entry per photo', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    await harness.settle();

    // Twenty swipes must not mean twenty presses of Back to leave the gallery.
    expect(harness.navigateCalls.at(-1)!.extras).toEqual({ replaceUrl: true });
  });

  it('lets the arrow keys type in the comment box instead of navigating', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });
    const before = harness.navigateCalls.length;

    const input = harness.host.querySelector('input[name="draft"]') as HTMLInputElement;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await harness.settle();

    expect(harness.navigateCalls.length).toBe(before);
  });

  it('bounds the sequence fetch rather than relying on a silent server cap', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos });

    const listReads = harness.reads.filter((read) => read.table === 'media' && read.limit !== null);
    expect(listReads.length).toBeGreaterThan(0);
    expect(listReads[0].limit).toBe(1000);
  });

  it('still shows the photo when the sequence cannot be loaded', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3', sequenceFails: true });

    // Degrades to one slide rather than blanking, and says so.
    expect(harness.host.querySelectorAll('img').length).toBe(1);
    expect(harness.host.textContent).toContain("Couldn't load the other photos in this trip.");
  });

  it('hides and shows the chrome on a tap', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    const topBar = harness.host.querySelector('a[aria-label="Back to timeline"]')!.closest('div')!;
    expect(topBar.classList).not.toContain('opacity-0');

    clickByLabel(harness.host, 'Hide controls');
    await harness.settle();
    expect(topBar.classList).toContain('opacity-0');

    clickByLabel(harness.host, 'Show controls');
    await harness.settle();
    expect(topBar.classList).not.toContain('opacity-0');
  });

  it('brings hidden chrome back when something in it takes focus', async () => {
    harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });

    clickByLabel(harness.host, 'Hide controls');
    await harness.settle();
    const topBar = harness.host.querySelector('a[aria-label="Back to timeline"]')!.closest('div')!;
    expect(topBar.classList).toContain('opacity-0');

    // No control may be focusable while invisible.
    topBar.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    await harness.settle();

    expect(topBar.classList).not.toContain('opacity-0');
  });

  /**
   * The axis, pinned.
   *
   * Every other spec in this file is axis-blind — they navigate by keyboard,
   * by chevron, or by driving the route directly, so the pager could quietly
   * revert to horizontal with all of them green. These are the ones that
   * would go red, and Karma runs real ChromeHeadless, so the scroll below is
   * a real scroll against real layout rather than a simulated one.
   */
  describe('the axis', () => {
    const track = () => harness.host.querySelector('.snap-y') as HTMLElement;

    const strideOf = (el: HTMLElement) =>
      (el.children[1] as HTMLElement).offsetTop - (el.children[0] as HTMLElement).offsetTop;

    it('is a vertical snap container', async () => {
      harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });
      const classes = track().classList;

      expect(classes).toContain('flex-col');
      expect(classes).toContain('snap-mandatory');
      expect(classes).toContain('overflow-y-auto');
      // Unconstrained, a pull past the FIRST photo chains to the document and
      // Chrome on Android turns it into pull-to-refresh — reloading the app
      // out from under someone looking at a picture. Horizontal never had
      // this failure mode, so nothing here inherited a guard against it.
      expect(classes).toContain('overscroll-y-contain');
      expect(classes).not.toContain('snap-x');
    });

    it('navigates from a real scroll that settles on a slide', async () => {
      harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });
      const el = track();

      // Harness guard (the dashboard carousel's lesson): with no real overflow
      // scrollTop stays 0 and everything below passes by finding nothing.
      expect(el.scrollHeight)
        .withContext('the track has no scroll range, so this spec proves nothing')
        .toBeGreaterThan(el.clientHeight);

      const stride = strideOf(el);
      expect(stride).toBeGreaterThan(0);

      el.scrollTop = stride * 3;
      el.dispatchEvent(new Event('scroll'));
      await harness.settle();

      expect(harness.navigateCalls.at(-1)!.path).toEqual(['/experiences', 'exp-1', 'photos', 'photo-4']);
    });

    it('ignores a scroll still travelling between snap points', async () => {
      harness = await renderPhotoDetail({ media: fourPhotos, photoId: 'photo-3' });
      const el = track();
      const before = harness.navigateCalls.length;
      const stride = strideOf(el);

      // Read through a getter rather than by assigning scrollTop: snap-mandatory
      // re-snaps a programmatic scroll to the nearest point, so the real
      // property cannot be made to hold a mid-flight value. What is under test
      // is PAGER_SNAP_TOLERANCE_PX — without it Math.round calls this a
      // landing and fires a navigation under a finger that is still moving.
      Object.defineProperty(el, 'scrollTop', { configurable: true, get: () => stride * 2.6 });
      el.dispatchEvent(new Event('scroll'));
      await harness.settle();

      expect(harness.navigateCalls.length).toBe(before);
    });
  });
});
