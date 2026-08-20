import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TimelineTabComponent } from './timeline-tab.component';
import { TimelinePhotoStore, TimelinePhoto } from '../timeline-photo.store';
import { ExperienceContext } from '../experience-context';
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

  it('offers upload through the camera FAB, with the accept list the bucket honors', async () => {
    await render(photosOnDay(1));

    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.getAttribute('accept')).toBe('image/*,video/mp4,video/quicktime');
    expect(input.hasAttribute('multiple')).toBeTrue();
    expect(input.getAttribute('aria-label')).toBe('Upload photos');
    expect(input.disabled).toBeFalse();
  });

  it('disables the FAB input and narrates progress while uploading', async () => {
    await render(photosOnDay(1));

    uploading.set(true);
    fixture.detectChanges();

    const input = fixture.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.disabled).toBeTrue();
    // The stub's uploadLabel is 'Add Media'; the point is the status line
    // renders the label signal while an upload is in flight.
    expect(text()).toContain('Add Media');
  });

  it('keeps the empty state, whose only upload affordance is the FAB', async () => {
    await render([]);

    expect(text()).toContain('Nothing here yet');
    const inputs = fixture.nativeElement.querySelectorAll('input[type="file"]');
    expect(inputs.length).withContext('exactly one file input: the FAB').toBe(1);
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
