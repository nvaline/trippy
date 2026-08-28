import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TimelineTabComponent } from './timeline-tab.component';
import { TimelinePhotoStore, TimelinePhoto } from './timeline-photo.store';
import { ExperienceContext } from '../shell/experience-context';
import { timelinePhotoStoreStub } from '../../../testing/store-stubs';

/**
 * How a video reads in the grid (F-140).
 *
 * Two template behaviours that fail silently if they regress, which is why
 * they are pinned here rather than left to the eye:
 *
 * - **A poster-less video must never reach the `<img>`.** `thumbUrl` falls back
 *   to the full media URL for photos, which is right — a photo predating
 *   thumbnails should cost bytes, not a blank cell. Applied to a video that
 *   fallback hands an `<img>` an mp4, and the tile paints as broken.
 * - **The badge is the only thing distinguishing a video tile from a photo
 *   tile.** Lose it and the grid claims a poster is a photo, and the user
 *   learns otherwise by tapping.
 */
describe('timeline video tiles', () => {
  let fixture: ComponentFixture<TimelineTabComponent>;

  function photo(overrides: Partial<TimelinePhoto> = {}): TimelinePhoto {
    return {
      id: 'm1',
      url: 'https://example.test/full.jpg',
      thumbUrl: 'https://example.test/thumb.jpg',
      caption: null,
      storagePath: 'e1/m1.jpg',
      thumbPath: 'e1/m1.thumb.jpg',
      uploadedBy: 'me',
      createdAt: '2026-08-10T10:00:00Z',
      mediaType: 'photo',
      ...overrides,
    };
  }

  async function render(photos: TimelinePhoto[]): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [TimelineTabComponent],
      providers: [
        provideRouter([]),
        { provide: TimelinePhotoStore, useValue: timelinePhotoStoreStub({ photos: signal(photos) }) },
        { provide: ExperienceContext, useValue: { experience: { id: 'e1', name: 'Kyoto', members: [] } } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(TimelineTabComponent);
    fixture.detectChanges();
  }

  const tiles = () => Array.from(fixture.nativeElement.querySelectorAll('a[href*="/photos/"]')) as HTMLElement[];

  it('marks a video tile with a play badge and leaves photo tiles bare', async () => {
    await render([
      photo({ id: 'm1', mediaType: 'photo' }),
      photo({ id: 'm2', mediaType: 'video', createdAt: '2026-08-10T11:00:00Z' }),
    ]);

    const badged = tiles().filter((tile) => tile.querySelector('svg path[d^="M8 5v14"]'));
    expect(badged.length).withContext('exactly one tile carries the play badge').toBe(1);
    expect(badged[0].getAttribute('href')).toContain('m2');
  });

  it('renders the poster in the img, not the video file', async () => {
    await render([photo({ mediaType: 'video', thumbUrl: 'https://example.test/poster.jpg' })]);

    const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://example.test/poster.jpg');
  });

  it('shows a placeholder instead of an img when a video has no poster', async () => {
    // thumbUrl is deliberately '' for a poster-less video (see the store's
    // mapper). An <img src=""> here would be a broken tile.
    await render([photo({ mediaType: 'video', thumbUrl: '' })]);

    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(tiles().length).withContext('the tile still exists and is still a link').toBe(1);
  });

  it('still falls back to the full image for a photo with no thumbnail', async () => {
    // The pairing assertion: the placeholder branch must not have swallowed
    // the F-164 fallback that keeps pre-thumbnail photos visible.
    await render([photo({ mediaType: 'photo', thumbUrl: 'https://example.test/full.jpg' })]);

    const img = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('https://example.test/full.jpg');
  });
});
