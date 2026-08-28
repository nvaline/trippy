import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PhotoDetailComponent } from './photo-detail.component';
import { AuthService } from '../../core/auth.service';
import { SupabaseService } from '../../core/supabase.service';
import { ExperienceService } from '../../dashboard/experience.service';
import { SignedUrlCache } from '../shared/signed-url-cache';

/**
 * "Set as cover" — who is offered it (F-086).
 *
 * The server is the enforcement: `set_experience_cover` checks the creator and
 * checks that the media belongs to the experience, and the probe suite proves
 * both by attempting them. So what these specs pin is narrower and is *not* a
 * security claim — it is that a member who would be refused is never shown the
 * button in the first place, because an affordance that fails on click is worse
 * than an absent one.
 *
 * The video case is the same argument for a different reason: a cover is a
 * still image, and a video row has no frame to use.
 */
describe('photo detail — the "Set as cover" action', () => {
  let fixture: ComponentFixture<PhotoDetailComponent>;
  let rpcCalls: { name: string; args: unknown }[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  function photoRow(mediaType: 'photo' | 'video') {
    return {
      id: 'photo-1',
      storage_path: 'exp-1/photo-1.jpg',
      thumb_path: null,
      caption: 'Sunset',
      uploaded_by: 'me',
      media_type: mediaType,
    };
  }

  function builder(table: string, mediaType: 'photo' | 'video') {
    const data = table === 'media' ? [photoRow(mediaType)] : [];
    const result = { data, error: null };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      select: () => self,
      eq: () => self,
      order: () => self,
      limit: () => self,
      single: () => Promise.resolve({ data: data[0] ?? null, error: data.length ? null : { code: 'PGRST116' } }),
      maybeSingle: () => Promise.resolve({ data: data[0] ?? null, error: null }),
      insert: () => self,
      update: () => self,
      delete: () => self,
      then: (resolve: (value: typeof result) => unknown) => resolve(result),
    };
    return self;
  }

  async function render(options: {
    creator: string;
    mediaType?: 'photo' | 'video';
    rpcFails?: boolean;
  }): Promise<HTMLElement> {
    rpcCalls = [];
    TestBed.resetTestingModule();

    await TestBed.configureTestingModule({
      imports: [PhotoDetailComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(new Map([['id', 'exp-1'], ['photoId', 'photo-1']]) as never) },
        },
        {
          provide: ExperienceService,
          useValue: {
            getById: () => ({ id: 'exp-1', name: 'Tahoe', createdBy: options.creator, members: [me] }),
            load: () => Promise.resolve(),
          },
        },
        { provide: AuthService, useValue: { userId: () => 'me', profile: signal({ display_name: 'Me' }) } },
        {
          provide: SupabaseService,
          useValue: {
            client: {
              from: (table: string) => builder(table, options.mediaType ?? 'photo'),
              rpc: (name: string, args: unknown) => {
                rpcCalls.push({ name, args });
                return Promise.resolve({
                  data: null,
                  error: options.rpcFails ? { message: 'nope' } : null,
                });
              },
            },
            rowGoneAt: signal(0),
          },
        },
        {
          provide: SignedUrlCache,
          useValue: {
            sign: () => Promise.resolve('blob:signed'),
            // signAll feeds the viewer's neighbour preload; refresh/forget are
            // the repair and delete paths. A stub missing any of them throws
            // from inside code this file is not even testing.
            signAll: (paths: string[]) => Promise.resolve(paths.map(() => 'blob:signed')),
            refresh: () => Promise.resolve('blob:signed'),
            forget: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PhotoDetailComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  function coverButton(host: HTMLElement): HTMLButtonElement | undefined {
    return Array.from(host.querySelectorAll('button')).find((b) => /cover/i.test(b.textContent ?? '')) as
      | HTMLButtonElement
      | undefined;
  }

  /**
   * The viewer keeps these actions behind the overflow menu, so every
   * assertion below has to open it first — including the two that assert the
   * button is ABSENT. Without opening, those would pass because nothing is
   * rendered at all, which would quietly destroy this file's own non-vacuity
   * argument (see the video test's comment).
   */
  async function openMenu(host: HTMLElement): Promise<void> {
    (host.querySelector('button[aria-label="More options"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('is offered to the creator', async () => {
    const host = await render({ creator: 'me' });
    await openMenu(host);

    expect(coverButton(host)).toBeDefined();
  });

  it('is absent for a member who is not the creator', async () => {
    const host = await render({ creator: 'someone-else' });
    await openMenu(host);

    expect(coverButton(host)).toBeUndefined();
  });

  it('is absent on a video, which has no still to use', async () => {
    // Note this passes for the *right* reason only because the creator case
    // above passes: with `creator: 'me'` the button would otherwise be present,
    // so its absence here is attributable to the media type alone.
    const host = await render({ creator: 'me', mediaType: 'video' });
    await openMenu(host);

    expect(coverButton(host)).toBeUndefined();
  });

  it('calls set_experience_cover with the photo being viewed', async () => {
    const host = await render({ creator: 'me' });
    await openMenu(host);

    coverButton(host)!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(rpcCalls).toEqual([
      { name: 'set_experience_cover', args: { p_experience_id: 'exp-1', p_media_id: 'photo-1' } },
    ]);
  });

  it('confirms, since the cover is not visible from this page', async () => {
    const host = await render({ creator: 'me' });
    await openMenu(host);

    coverButton(host)!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    // The menu deliberately stays open so the confirmation is visible.
    expect(coverButton(host)!.textContent).toContain('Cover set');
    expect(coverButton(host)!.disabled).toBeTrue();
  });

  it('renders the failure where the user can see it', async () => {
    // `coverError` was set and rendered nowhere until the 1i redesign — the one
    // failure on this screen that was invisible to the person who caused it.
    const host = await render({ creator: 'me', rpcFails: true });
    await openMenu(host);

    coverButton(host)!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const alerts = Array.from(host.querySelectorAll('[role="alert"]')).map((el) => el.textContent ?? '');
    expect(alerts.some((text) => text.includes("Couldn't set that as the cover"))).toBeTrue();
  });
});
