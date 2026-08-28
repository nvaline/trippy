import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TimelineTabComponent } from './timeline-tab.component';
import { TimelinePhotoStore, TimelinePhoto } from './timeline-photo.store';
import { ExperienceContext } from '../shell/experience-context';
import { timelinePhotoStoreStub } from '../../../testing/store-stubs';

/**
 * The redesigned grid (design 1d): day headers with counts, the featured
 * first tile, the six-tile cap with its "+N" expansion, and the camera FAB.
 *
 * The grid's DOM had almost no coverage before this file — the featured span,
 * the cap arithmetic, the expansion, the day counts, the FAB's accept list and
 * the per-img repair binding could all regress with a green suite. The pure
 * window/threshold rules live in timeline-grouping.spec.ts; this file pins
 * that the template actually renders them.
 */
describe('timeline grid (design 1d)', () => {
  let fixture: ComponentFixture<TimelineTabComponent>;
  let repairPhotoUrl: jasmine.Spy;
  let loadMore: jasmine.Spy;
  let uploading: ReturnType<typeof signal<boolean>>;

  function photo(id: string, overrides: Partial<TimelinePhoto> = {}): TimelinePhoto {
    return {
      id,
      url: `https://example.test/${id}.jpg`,
      thumbUrl: `https://example.test/${id}.thumb.jpg`,
      caption: null,
      storagePath: `e1/${id}.jpg`,
      thumbPath: `e1/${id}.thumb.jpg`,
      uploadedBy: 'me',
      createdAt: '2026-08-10T10:00:00Z',
      mediaType: 'photo',
      ...overrides,
    };
  }

  function photosOnDay(count: number): TimelinePhoto[] {
    return Array.from({ length: count }, (_, i) => photo(`p${i + 1}`));
  }

  async function render(photos: TimelinePhoto[], options: { hasMore?: boolean } = {}): Promise<void> {
    repairPhotoUrl = jasmine.createSpy('repairPhotoUrl').and.resolveTo(undefined);
    loadMore = jasmine.createSpy('loadMore').and.resolveTo(undefined);
    uploading = signal(false);

    await TestBed.configureTestingModule({
      imports: [TimelineTabComponent],
      providers: [
        provideRouter([]),
        {
          provide: TimelinePhotoStore,
          useValue: timelinePhotoStoreStub({
            photos: signal(photos),
            hasMore: signal(options.hasMore ?? false),
            uploadingPhotos: uploading,
            repairPhotoUrl,
            loadMore,
          }),
        },
        { provide: ExperienceContext, useValue: { experience: { id: 'e1', name: 'Kyoto', members: [] } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TimelineTabComponent);
    fixture.detectChanges();
  }

  const anchors = () => Array.from(fixture.nativeElement.querySelectorAll('a[href*="/photos/"]')) as HTMLElement[];
  const overflowButton = () =>
    (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      (b.getAttribute('aria-label') ?? '').startsWith('Show '),
    );
  const text = () => fixture.nativeElement.textContent as string;

  const fab = () => fixture.nativeElement.querySelector('button[aria-label="Add photos"]') as HTMLButtonElement;

  /**
   * Force the primary-pointer answer the component reads at construction.
   *
   * Must be installed BEFORE `render()`: `canUseCamera` is read once, on
   * purpose, so a spy applied afterwards would change nothing and the spec
   * would quietly assert the desktop path while claiming to test the phone.
   */
  function pretendPointer(kind: 'coarse' | 'fine'): void {
    spyOn(window, 'matchMedia').and.callFake(
      (query: string) =>
        ({
          matches: query.includes('pointer: coarse') ? kind === 'coarse' : false,
          media: query,
          onchange: null,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          addListener: () => undefined,
          removeListener: () => undefined,
          dispatchEvent: () => false,
        }) as unknown as MediaQueryList,
    );
  }

  it('heads each day with its label and a natural-language count', async () => {
    await render([
      photo('p1'),
      photo('p2', { mediaType: 'video' }),
      photo('p3', { mediaType: 'video' }),
    ]);

    // Wording matrix lives in timeline-grouping.spec.ts; this pins that the
    // template renders the summary beside the label at all.
    expect(text()).toContain('1 photo · 2 videos');
  });

  it('features the first tile of a three-photo day, and not of a two-photo day', async () => {
    await render(photosOnDay(3));
    expect(anchors()[0].classList).toContain('col-span-2');
    expect(anchors()[0].classList).toContain('row-span-2');
    expect(anchors()[1].classList).not.toContain('col-span-2');

    fixture.destroy();
    TestBed.resetTestingModule();

    await render(photosOnDay(2));
    expect(anchors()[0].classList).not.toContain('col-span-2');
  });

  it('caps a big day at six tiles, the sixth carrying the overflow count', async () => {
    await render(photosOnDay(8));

    expect(anchors().length).toBe(5);
    const more = overflowButton()!;
    // The label ends with the day's own label, which shifts with the runner's
    // timezone (CI runs under TZ=Asia/Tokyo) — pin the stable half.
    expect(more.getAttribute('aria-label')).toMatch(/^Show 2 more from /);
    expect(more.textContent).toContain('+2');
  });

  it('expands the day in place, keeping the featured tile', async () => {
    await render(photosOnDay(8));

    overflowButton()!.click();
    fixture.detectChanges();

    expect(anchors().length).toBe(8);
    expect(overflowButton()).toBeUndefined();
    expect(anchors()[0].classList).toContain('col-span-2');
  });

  it('every rendered img repairs its signed URL on error — the overflow tile too', async () => {
    // The static guard (signed-url-ttl.test.mjs) is satisfied by ONE binding in
    // the template, so a new img site missing it ships silently broken
    // thumbnails at the one-hour TTL. This asserts the behavior per img.
    await render(photosOnDay(8));

    const imgs = Array.from(fixture.nativeElement.querySelectorAll('img')) as HTMLImageElement[];
    expect(imgs.length).withContext('five anchor tiles plus the overflow tile').toBe(6);
    for (const img of imgs) {
      img.dispatchEvent(new Event('error'));
    }
    expect(repairPhotoUrl).toHaveBeenCalledTimes(6);
  });

  it('offers upload with the accept list the bucket honors — on BOTH inputs', async () => {
    await render(photosOnDay(1));

    const inputs = Array.from(
      fixture.nativeElement.querySelectorAll('input[type="file"]'),
    ) as HTMLInputElement[];
    expect(inputs.length).withContext('library and camera').toBe(2);

    for (const input of inputs) {
      // Both, deliberately: a camera input narrowed to image/* would mean the
      // bucket accepts video the camera cannot record. promised-capabilities
      // reads every accept= in the file for the same reason.
      expect(input.getAttribute('accept')).toBe('image/*,video/mp4,video/quicktime');
      expect(input.disabled).toBeFalse();
      // hidden, not sr-only: sr-only leaves them focusable, which would put
      // two tab stops that look like nothing in front of the FAB.
      expect(input.classList).toContain('hidden');
    }
  });

  it('opens the camera from the camera input and only that one', async () => {
    await render(photosOnDay(1));

    const camera = fixture.nativeElement.querySelector('input[capture]') as HTMLInputElement;
    expect(camera).withContext('nothing carries capture, so no input opens a camera').not.toBeNull();
    expect(camera.getAttribute('capture')).toBe('environment');
    // `capture` hands back exactly one recording, so `multiple` would promise
    // a selection the camera cannot make.
    expect(camera.hasAttribute('multiple')).toBeFalse();

    const library = Array.from(
      fixture.nativeElement.querySelectorAll('input[type="file"]:not([capture])'),
    ) as HTMLInputElement[];
    expect(library.length).toBe(1);
    expect(library[0].hasAttribute('multiple')).withContext('the library path takes a batch').toBeTrue();
  });

  it('disables the FAB and both inputs, and narrates progress, while uploading', async () => {
    await render(photosOnDay(1));

    uploading.set(true);
    fixture.detectChanges();

    expect(fab().disabled).toBeTrue();
    for (const input of Array.from(
      fixture.nativeElement.querySelectorAll('input[type="file"]'),
    ) as HTMLInputElement[]) {
      // Belt and braces: `.click()` on a disabled input is a no-op too, so the
      // programmatic path cannot outrun the guard on the button.
      expect(input.disabled).toBeTrue();
    }
    // The stub's uploadLabel is 'Add Media'; the point is the status line
    // renders the label signal while an upload is in flight.
    expect(text()).toContain('Add Media');
  });

  it('keeps the empty state, whose only upload affordance is the FAB', async () => {
    await render([]);

    expect(text()).toContain('Nothing here yet');
    expect(fab()).withContext('the FAB is the empty state’s only way in').not.toBeNull();
    const triggers = Array.from(fixture.nativeElement.querySelectorAll('button')).filter((b) =>
      ['Add photos'].includes((b as HTMLButtonElement).getAttribute('aria-label') ?? ''),
    );
    expect(triggers.length).withContext('exactly one upload entry point').toBe(1);
  });

  describe('choosing where the media comes from', () => {
    /**
     * Nothing static can hold these. The FAB used to be a `<label>`, so its
     * behaviour was the browser's; now it is a click handler that forks on a
     * media query, and both arms end in a programmatic `.click()` on a hidden
     * input — invisible to every guard script and to the a11y lint rules.
     */

    it('asks first on a touch device', async () => {
      pretendPointer('coarse');
      await render(photosOnDay(1));

      expect(fab().getAttribute('aria-haspopup')).toBe('dialog');
      expect(text()).not.toContain('Take a photo');

      fab().click();
      fixture.detectChanges();

      expect(text()).toContain('Take a photo');
      expect(text()).toContain('Choose from library');
    });

    it('sends each choice to its own input', async () => {
      pretendPointer('coarse');
      await render(photosOnDay(1));

      const camera = fixture.nativeElement.querySelector('input[capture]') as HTMLInputElement;
      const library = fixture.nativeElement.querySelector(
        'input[type="file"]:not([capture])',
      ) as HTMLInputElement;
      const cameraClick = spyOn(camera, 'click');
      const libraryClick = spyOn(library, 'click');

      const choose = (label: string) =>
        (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[])
          .find((b) => b.textContent?.includes(label))!
          .click();

      fab().click();
      fixture.detectChanges();
      choose('Take a photo');
      fixture.detectChanges();

      expect(cameraClick).toHaveBeenCalledTimes(1);
      expect(libraryClick).not.toHaveBeenCalled();
      // Closed before the picker opens — otherwise the sheet is stranded
      // behind a modal OS dialog.
      expect(text()).not.toContain('Choose from library');

      fab().click();
      fixture.detectChanges();
      choose('Choose from library');
      fixture.detectChanges();

      expect(libraryClick).toHaveBeenCalledTimes(1);
      expect(cameraClick).toHaveBeenCalledTimes(1);
    });

    it('skips the question on a desktop, where the camera choice would be a lie', async () => {
      pretendPointer('fine');
      await render(photosOnDay(1));

      const library = fixture.nativeElement.querySelector(
        'input[type="file"]:not([capture])',
      ) as HTMLInputElement;
      const libraryClick = spyOn(library, 'click');

      // `capture` is ignored outright by desktop browsers, so "Take a photo"
      // would open the file picker — a control doing something other than what
      // it says (F-106). A choice between one real option and a cancel is not
      // a choice worth a tap.
      expect(fab().getAttribute('aria-haspopup')).toBeNull();

      fab().click();
      fixture.detectChanges();

      expect(text()).not.toContain('Take a photo');
      expect(libraryClick).withContext('straight to the picker').toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the load-more control', async () => {
    await render(photosOnDay(2), { hasMore: true });

    const button = (Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.textContent?.trim() === 'Load more photos',
    )!;
    expect(button).toBeDefined();
    button.click();
    expect(loadMore).toHaveBeenCalled();
  });
});
