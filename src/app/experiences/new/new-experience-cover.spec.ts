import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NewExperienceComponent } from './new-experience.component';
import { ExperienceService } from '../../dashboard/experience.service';
import { GeocodingService } from '../../map/geocoding.service';
import { LocationSearchService } from '../../shared/location-search.service';
import { FriendsService } from '../../friends/friends.service';
import { MemberInvitesService } from '../shell/member-invites.service';
import { experienceServiceStub, friendsServiceStub, memberInvitesServiceStub } from '../../../testing/store-stubs';
import { tinyJpegFile } from '../../../testing/tiny-jpeg';

/**
 * Choosing a cover photo while creating a trip.
 *
 * The upload itself lives on `ExperienceService.setCoverFromFile` (see
 * `experience-cover-upload.spec.ts` for its three steps); this file is about the
 * picker — what it accepts, what it refuses, and **when** it refuses.
 *
 * The refusals all happen at PICK time rather than at submit, which is the
 * point: a file this browser cannot decode would otherwise be discovered after
 * the trip already exists, when the only thing left to do is apologise. Same
 * reasoning as the video poster's decode gate (F-140/F-147).
 */
describe('new experience — the cover photo', () => {
  let fixture: ComponentFixture<NewExperienceComponent>;
  let coverCalls: { experienceId: string; file: File }[];
  let coverSucceeds: boolean;
  let navigations: unknown[][];

  /**
   * A real, decodable JPEG — COMMITTED BYTES, never encoded here (F-269).
   *
   * The picker's accept path runs a genuine
   * decode, which is the point; the ENCODE was never the point. Encoding is the fragile half: it is
   * what made both video specs flake on two different machines, and the class
   * `avatar-fixture.ts` was created to remove. Nothing here asserts on the
   * picture, only that a browser can decode it, so committed bytes are
   * strictly better. `scripts/spec-media-encoding.test.mjs` keeps it that way.
   */
  async function realImage(name = 'beach.jpg'): Promise<File> {
    return tinyJpegFile(name);
  }

  /** Claims to be an image and is not — the undecodable case, without needing a real HEIC. */
  function brokenImage(): File {
    return new File([new Uint8Array([1, 2, 3, 4, 5])], 'broken.jpg', { type: 'image/jpeg' });
  }

  const host = () => fixture.nativeElement as HTMLElement;
  const coverInput = () => host().querySelector('input[type="file"]') as HTMLInputElement;
  const preview = () => host().querySelector('img') as HTMLImageElement | null;
  const text = () => host().textContent ?? '';

  function button(label: string): HTMLButtonElement | undefined {
    return (Array.from(host().querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes(label),
    );
  }

  /**
   * Drives the real (change) handler with a chosen file. `files` is read-only,
   * so it is redefined — the component reads `input.files?.[0]` and then clears
   * `input.value`, exactly as a browser would deliver it.
   */
  async function pick(file: File): Promise<void> {
    const input = coverInput();
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));

    // Polled rather than awaited once: the handler decodes on a real canvas
    // via createImageBitmap, which zone.js does not patch, so whenStable()
    // returns while the decode is still in flight. Settles on whichever
    // outcome arrives — a preview or a refusal.
    //
    // The ceiling is deliberately generous. A REAL decode competes with
    // whatever else the machine is doing, and at 400ms these four specs went
    // red on a loaded CI runner (2026-08-22) while every local run and a
    // replay of that run's own seed stayed green. Settling is immediate in
    // the common case, so a high ceiling costs nothing — it only extends the
    // wait where the old one gave up early.
    //
    // And giving up now THROWS. Returning silently made a harness timeout
    // surface as "no preview" three assertions later, which reads exactly
    // like the feature being broken: the probes directory's founding lesson,
    // in a Karma spec.
    for (let i = 0; i < 400; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
      if (preview() || host().querySelector('[role="alert"]')) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('pick(): the decode produced neither a preview nor a refusal before the poll ceiling');
  }

  async function fillAndSubmit(): Promise<void> {
    const set = (id: string, value: string) => {
      const el = host().querySelector(`#${id}`) as HTMLInputElement;
      el.value = value;
      el.dispatchEvent(new Event('input'));
    };
    set('name', 'Tahoe');
    set('startDate', '2026-09-01');
    fixture.detectChanges();
    host().querySelector('form')!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    coverCalls = [];
    coverSucceeds = true;
    navigations = [];

    await TestBed.configureTestingModule({
      imports: [NewExperienceComponent],
      providers: [
        provideRouter([]),
        {
          provide: ExperienceService,
          useValue: experienceServiceStub({
            addExperience: () => Promise.resolve({ id: 'exp-new' } as never),
            updateExperienceCoordinates: () => undefined,
            setCoverFromFile: (experienceId: string, file: File) => {
              coverCalls.push({ experienceId, file });
              return Promise.resolve(coverSucceeds);
            },
          }),
        },
        { provide: GeocodingService, useValue: { persistCoordinates: () => Promise.resolve() } },
        { provide: LocationSearchService, useValue: { search: () => Promise.resolve([]) } },
        { provide: FriendsService, useValue: friendsServiceStub() },
        { provide: MemberInvitesService, useValue: memberInvitesServiceStub() },
      ],
    }).compileComponents();

    spyOn(TestBed.inject(Router), 'navigate').and.callFake((commands: unknown[]) => {
      navigations.push(commands);
      return Promise.resolve(true);
    });

    fixture = TestBed.createComponent(NewExperienceComponent);
    fixture.detectChanges();
  });

  it('offers a cover as optional, and says it joins the trip’s photos', () => {
    // The one thing a user could be surprised by, said before they choose: a
    // cover IS a media row (F-086), so it necessarily shows on the timeline.
    expect(text()).toContain('Add a cover photo');
    expect(text()).toContain('Optional');
    expect(text()).toContain("it joins the trip's photos too");
    expect(preview()).toBeNull();
  });

  it('previews a chosen image as a data URL, never a blob URL', async () => {
    await pick(await realImage());

    const src = preview()!.getAttribute('src')!;
    // The CSP contract. `img-src` allows 'self', data: and the two Supabase
    // origins — NOT blob:. `ng serve` sends no CSP, so an object URL would
    // preview perfectly here and be blocked in production, which no local
    // check would ever catch.
    expect(src.startsWith('data:image/')).withContext(src.slice(0, 24)).toBeTrue();
    expect(src.startsWith('blob:')).toBeFalse();
    expect(button('Remove')).toBeDefined();
    expect(button('Change')).toBeDefined();
  });

  it('takes the cover back off', async () => {
    await pick(await realImage());
    expect(preview()).not.toBeNull();

    button('Remove')!.click();
    fixture.detectChanges();

    expect(preview()).toBeNull();
    expect(text()).toContain('Add a cover photo');
  });

  it('refuses a file this browser cannot decode, at the picker', async () => {
    await pick(brokenImage());

    expect(host().querySelector('[role="alert"]')?.textContent).toContain("can't open that image");
    expect(preview()).withContext('nothing was accepted').toBeNull();
  });

  it('refuses something that is not an image at all', async () => {
    await pick(new File(['hello'], 'notes.txt', { type: 'text/plain' }));

    expect(text()).toContain('Choose an image for the cover.');
    expect(preview()).toBeNull();
  });

  it('refuses an image over the timeline’s own photo ceiling', async () => {
    const huge = new File([new Uint8Array(1)], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(huge, 'size', { value: 16 * 1024 * 1024 });
    await pick(huge);

    expect(text()).toContain('over 15MB');
    expect(preview()).toBeNull();
  });

  it('uploads the cover into the trip that was just created', async () => {
    const file = await realImage();
    await pick(file);
    await fillAndSubmit();

    // After the insert, necessarily: a media row needs an experience id, so
    // this cannot be part of the create itself.
    expect(coverCalls).toEqual([{ experienceId: 'exp-new', file }]);
    expect(navigations.at(-1)).toEqual(['/experiences', 'exp-new']);
  });

  it('does not upload anything when no cover was chosen', async () => {
    await fillAndSubmit();

    expect(coverCalls).toEqual([]);
    expect(navigations.at(-1)).toEqual(['/experiences', 'exp-new']);
  });

  it('says so rather than navigating when the cover could not be uploaded', async () => {
    coverSucceeds = false;
    await pick(await realImage());
    await fillAndSubmit();

    // The trip exists, so the form — and above all its Create button — must
    // not: pressing it again would create a second trip.
    expect(host().querySelector('form')).toBeNull();
    expect(text()).toContain("the cover photo couldn't be uploaded");
    expect(navigations).withContext('never navigated past the failure').toEqual([]);
    expect(host().querySelector('a[href="/experiences/exp-new"]')).not.toBeNull();
  });
});
