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
 * The photo page's three forms — caption, comment edit, new comment — submitted
 * in states they refuse.
 *
 * Worth one harness because the three sit inches apart and answer an empty
 * field **differently on purpose**, which is the sort of thing that reads as
 * inconsistency until it is written down:
 *
 * - an empty **caption** is a valid save; it clears the caption,
 * - an empty **comment edit** is refused, since a comment with no body is not a
 *   comment (deleting is a separate, confirmed action),
 * - an empty **new comment** is refused the same way.
 *
 * The two refusals are enforced by a `disabled` submit button rather than a
 * message, which is the right shape here: the field is visibly empty, so there
 * is nothing to explain, and there is nothing to preserve. What these specs pin
 * is that the guard is real on both layers — a disabled control *and* a check
 * in the method — because the disabled attribute is a UI-layer promise and this
 * project's own convention is that a rule enforced in one layer is not enforced.
 */
describe('photo detail — what the three forms do with an empty field', () => {
  let fixture: ComponentFixture<PhotoDetailComponent>;
  let writes: { table: string; op: string; payload: unknown }[];

  const me = { id: 'me', displayName: 'Me', initials: 'ME', color: 'bg-indigo-500', role: 'member' as const };

  const rows: Record<string, unknown[]> = {
    media: [{ id: 'photo-1', storage_path: 'exp-1/photo-1.jpg', thumb_path: null, caption: 'Sunset', uploaded_by: 'me' }],
    comments: [
      {
        id: 'comment-1',
        body: 'Beautiful',
        author_id: 'me',
        created_at: '2026-08-06T12:00:00Z',
        edited_at: null,
        deleted_at: null,
      },
    ],
    reactions: [],
  };

  /**
   * A PostgREST-shaped stub: every filter/order call returns the builder, and
   * the builder is thenable so a bare `await` resolves like the real one.
   */
  function builder(table: string) {
    const data = rows[table] ?? [];
    const result = { data, error: null };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const self: any = {
      select: () => self,
      eq: () => self,
      order: () => self,
      limit: () => self,
      single: () => Promise.resolve({ data: data[0] ?? null, error: data.length ? null : { code: 'PGRST116' } }),
      maybeSingle: () => Promise.resolve({ data: data[0] ?? null, error: null }),
      insert: (payload: unknown) => {
        writes.push({ table, op: 'insert', payload });
        return self;
      },
      update: (payload: unknown) => {
        writes.push({ table, op: 'update', payload });
        return self;
      },
      delete: () => {
        writes.push({ table, op: 'delete', payload: null });
        return self;
      },
      then: (resolve: (value: typeof result) => unknown) => resolve(result),
    };
    return self;
  }

  function form(which: 'caption' | 'commentEdit' | 'newComment'): HTMLFormElement {
    const name = { caption: 'captionDraft', commentEdit: 'commentEditDraft', newComment: 'draft' }[which];
    const input = fixture.nativeElement.querySelector(`[name="${name}"]`) as HTMLElement;
    return input.closest('form') as HTMLFormElement;
  }

  function input(name: string): HTMLInputElement {
    return fixture.nativeElement.querySelector(`[name="${name}"]`);
  }

  function type(name: string, value: string): void {
    const element = input(name);
    element.value = value;
    element.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function clickByLabel(label: string): void {
    const target = Array.from(fixture.nativeElement.querySelectorAll('button')).find(
      (b) =>
        (b as HTMLButtonElement).getAttribute('aria-label') === label ||
        (b as HTMLButtonElement).textContent!.trim() === label,
    ) as HTMLButtonElement;
    target.click();
    fixture.detectChanges();
  }

  async function settle(): Promise<void> {
    await fixture.whenStable();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(async () => {
    writes = [];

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
          useValue: { getById: () => ({ id: 'exp-1', name: 'Tahoe', members: [me] }) },
        },
        { provide: AuthService, useValue: { userId: () => 'me', profile: signal({ display_name: 'Me' }) } },
        {
          provide: SupabaseService,
          useValue: { client: { from: (table: string) => builder(table) }, rowGoneAt: signal(0) },
        },
        {
          provide: SignedUrlCache,
          useValue: {
            sign: () => Promise.resolve('blob:signed'),
            // The viewer's neighbour preload and repair paths run whether or
            // not this file exercises them; a thinner stub throws from inside
            // code these specs are not testing.
            signAll: (paths: string[]) => Promise.resolve(paths.map(() => 'blob:signed')),
            refresh: () => Promise.resolve('blob:signed'),
            forget: () => undefined,
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PhotoDetailComponent);
    fixture.detectChanges();
    await settle();
  });

  it('renders the photo and its comment, so nothing below passes vacuously', () => {
    expect(fixture.nativeElement.textContent).toContain('Beautiful');
  });

  describe('new comment', () => {
    it('cannot be posted empty', () => {
      const send = form('newComment').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(send.disabled).toBeTrue();

      send.click();
      fixture.detectChanges();

      expect(writes.filter((w) => w.op === 'insert')).toEqual([]);
    });

    it('refuses whitespace as well as emptiness', async () => {
      type('draft', '   ');

      const send = form('newComment').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(send.disabled).toBeTrue();

      // And the method itself refuses, not only the button: the guard exists on
      // both layers because a disabled attribute is a UI-layer promise.
      form('newComment').dispatchEvent(new Event('submit'));
      await settle();

      expect(writes.filter((w) => w.op === 'insert')).toEqual([]);
    });

    it('posts a real comment', async () => {
      type('draft', 'Great shot');
      form('newComment').dispatchEvent(new Event('submit'));
      await settle();

      expect(writes.filter((w) => w.table === 'comments' && w.op === 'insert').length).toBe(1);
    });
  });

  describe('comment edit', () => {
    beforeEach(async () => {
      // The 1i viewer keeps the thread in a sheet that peeks. Expanding is a
      // real step rather than a testing convenience: at peek the thread is not
      // in the DOM at all, deliberately — markup that is off-screen but present
      // is still reachable by Tab and by a screen reader.
      clickByLabel('Comments');
      await settle();
      clickByLabel('Edit');
      await settle();
    });

    it('opens holding the existing body, not an empty field', () => {
      expect(input('commentEditDraft').value).toBe('Beautiful');
    });

    it('refuses an emptied edit rather than blanking the comment', async () => {
      // Clearing the text is not how a comment is removed — deleting is its own
      // confirmed action — so this must not become an empty comment.
      type('commentEditDraft', '');

      const save = form('commentEdit').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(save.disabled).toBeTrue();

      form('commentEdit').dispatchEvent(new Event('submit'));
      await settle();

      expect(writes.filter((w) => w.op === 'update')).toEqual([]);
    });

    it('keeps the edit open with the text intact when it is refused', async () => {
      type('commentEditDraft', '   ');
      form('commentEdit').dispatchEvent(new Event('submit'));
      await settle();

      // Still in edit mode — dropping back to the read view here would look
      // like the edit had been saved.
      expect(input('commentEditDraft')).not.toBeNull();
      expect(input('commentEditDraft').value).toBe('   ');
    });

    it('saves a real edit', async () => {
      type('commentEditDraft', 'Beautiful shot');
      form('commentEdit').dispatchEvent(new Event('submit'));
      await settle();

      expect(writes.filter((w) => w.table === 'comments' && w.op === 'update').length).toBe(1);
    });
  });

  describe('caption', () => {
    beforeEach(async () => {
      // Editing the caption is an overflow-menu action in the 1i viewer.
      clickByLabel('More options');
      await settle();
      clickByLabel('Edit caption');
      await settle();
    });

    it('treats an empty caption as a save, not a refusal', async () => {
      // The deliberate difference from the other two: clearing the field is how
      // a caption is removed, so the button stays live and the write happens.
      type('captionDraft', '');

      const save = form('caption').querySelector('button[type="submit"]') as HTMLButtonElement;
      expect(save.disabled).toBeFalse();

      form('caption').dispatchEvent(new Event('submit'));
      await settle();

      expect(writes.filter((w) => w.table === 'media' && w.op === 'update')).toEqual([
        { table: 'media', op: 'update', payload: { caption: null } },
      ]);
    });
  });
});
