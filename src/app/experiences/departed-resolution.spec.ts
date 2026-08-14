import { TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { signal } from '@angular/core';
import { AuthService } from '../core/auth.service';
import { SupabaseService } from '../core/supabase.service';
import { ExperienceService } from '../dashboard/experience.service';
import { ExperienceContext } from './experience-context';

/**
 * Resolving people who are no longer on the roster (F-225).
 *
 * A removed member's unsettled share, a leaver's chat messages and a deleted
 * account's photos all carry ids the roster cannot resolve — and every one of
 * them rendered as a grey "Unknown user ?", which for a debt means the ledger
 * cannot say WHO owes. Their profiles still exist by design (removal deletes
 * membership only; deletion anonymises to a "Deleted user" shell, F-243), so
 * the context now looks the profile up once and caches it.
 *
 * The "Deleted user" case is also a published promise: the privacy policy says
 * departed accounts' content is "shown as Deleted user", and until this fix
 * the app rendered "Unknown user" instead.
 */
describe('ExperienceContext — resolving departed people (F-225)', () => {
  const ROSTERED = { id: 'on-roster', displayName: 'Ada', initials: 'AD', color: 'bg-teal-700', role: 'member' as const };
  let profileRows: Record<string, { id: string; display_name: string; avatar_url: string | null } | null>;
  let profileFetches: string[];

  // null means "no experience loaded" — NOT undefined, which would trigger the
  // default parameter and quietly test the wrong thing (it did).
  function build(experience: object | null = { id: 'e1', members: [ROSTERED] }): ExperienceContext {
    profileFetches = [];

    TestBed.configureTestingModule({
      providers: [
        ExperienceContext,
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: new Map([['id', 'e1']]) } } },
        { provide: ExperienceService, useValue: { getById: () => experience ?? undefined, load: () => Promise.resolve(), loadFailed: signal(false) } },
        { provide: AuthService, useValue: { userId: () => 'me' } },
        {
          provide: SupabaseService,
          useValue: {
            rowGoneAt: signal(0),
            client: {
              from: () => ({
                select: () => ({
                  eq: (_column: string, id: string) => ({
                    maybeSingle: () => {
                      profileFetches.push(id);
                      return Promise.resolve({ data: profileRows[id] ?? null, error: null });
                    },
                  }),
                }),
              }),
            },
          },
        },
      ],
    });

    return TestBed.inject(ExperienceContext);
  }

  /** resolveAuthor's lookup lands on a microtask, then a promise. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve));
    await new Promise((resolve) => setTimeout(resolve));
  }

  it('resolves a roster member without ever asking the network', () => {
    const context = build();

    expect(context.resolveAuthor('on-roster').displayName).toBe('Ada');
    expect(profileFetches).toEqual([]);
  });

  it('resolves a departed id to their real profile, fetched exactly once', async () => {
    profileRows = { gone: { id: 'gone', display_name: 'Casey', avatar_url: null } };
    const context = build();

    // Placeholder first — resolveAuthor is synchronous and render-safe.
    expect(context.resolveAuthor('gone').displayName).toBe('Unknown user');
    context.resolveAuthor('gone');
    await settle();

    const resolved = context.resolveAuthor('gone');
    expect(resolved.displayName).toBe('Casey');
    expect(resolved.initials).not.toBe('?');
    expect(profileFetches).withContext('repeated resolution must not repeat the fetch').toEqual(['gone']);
  });

  it('renders a deleted account as the "Deleted user" the privacy policy promises', async () => {
    // F-243 leaves a scrubbed shell whose display_name IS "Deleted user"; the
    // roster miss used to overwrite that promise with "Unknown user".
    profileRows = { erased: { id: 'erased', display_name: 'Deleted user', avatar_url: null } };
    const context = build();

    context.resolveAuthor('erased');
    await settle();

    expect(context.resolveAuthor('erased').displayName).toBe('Deleted user');
  });

  it('keeps the placeholder for a profile that does not exist, without retry loops', async () => {
    profileRows = {};
    const context = build();

    context.resolveAuthor('ghost');
    await settle();

    expect(context.resolveAuthor('ghost').displayName).toBe('Unknown user');
    await settle();
    expect(profileFetches).withContext('a missing profile is asked about once, not per render').toEqual(['ghost']);
  });

  it('isDeparted answers from the roster', () => {
    profileRows = {};
    const context = build();
    expect(context.isDeparted('on-roster')).toBeFalse();
    expect(context.isDeparted('gone')).toBeTrue();
  });

  it('isDeparted is never true while no experience is loaded', () => {
    // "Departed" is a claim about the roster; with no roster there is no
    // verdict, and a marker that appeared during a cold load would read as an
    // accusation the data cannot back.
    profileRows = {};
    const context = build(null);
    expect(context.isDeparted('anyone')).toBeFalse();
  });
});
