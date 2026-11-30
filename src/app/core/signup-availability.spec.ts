import { SignupAvailability, readSignupsOpen } from './signup-availability';
import { describeAuthError } from './auth-error';
import { SIGNUPS_CLOSED_MESSAGE } from './signup-availability';

/**
 * Portfolio mode reads GoTrue's live `disable_signup`. The read must close the
 * UI only on an explicit `true`, and fail OPEN on everything else — a wrongly
 * closed screen turns away a real person, while a wrongly open one is still
 * refused by GoTrue and explained by `describeAuthError`.
 */
describe('readSignupsOpen', () => {
  const URL = 'https://example.supabase.co';
  const KEY = 'sb_publishable_test';

  function respond(status: number, body: unknown): jasmine.Spy<typeof fetch> {
    return jasmine
      .createSpy<typeof fetch>('fetch')
      .and.resolveTo(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
  }

  it('reads the public settings endpoint with the publishable key', async () => {
    const fetchSpy = respond(200, { disable_signup: false });

    await readSignupsOpen(URL, KEY, fetchSpy);

    const [url, init] = fetchSpy.calls.mostRecent().args;
    expect(url).toBe(`${URL}/auth/v1/settings`);
    expect((init?.headers as Record<string, string>)['apikey']).toBe(KEY);
  });

  it('is closed only when GoTrue says disable_signup: true', async () => {
    expect(await readSignupsOpen(URL, KEY, respond(200, { disable_signup: true }))).toBeFalse();
  });

  it('is open when GoTrue says disable_signup: false', async () => {
    expect(await readSignupsOpen(URL, KEY, respond(200, { disable_signup: false }))).toBeTrue();
  });

  it('fails open on a non-2xx answer', async () => {
    expect(await readSignupsOpen(URL, KEY, respond(503, { disable_signup: true }))).toBeTrue();
  });

  it('fails open when the request itself throws', async () => {
    const fetchSpy = jasmine.createSpy<typeof fetch>('fetch').and.rejectWith(new TypeError('offline'));
    expect(await readSignupsOpen(URL, KEY, fetchSpy)).toBeTrue();
  });

  it('fails open on a body that is not the settings object', async () => {
    expect(await readSignupsOpen(URL, KEY, respond(200, 'not json'))).withContext('unparseable').toBeTrue();
    expect(await readSignupsOpen(URL, KEY, respond(200, null))).withContext('null').toBeTrue();
    expect(await readSignupsOpen(URL, KEY, respond(200, { disable_signup: 'true' })))
      .withContext('a truthy string is not an explicit true')
      .toBeTrue();
  });
});

describe('SignupAvailability', () => {
  it('defaults to open, so a screen never closes before the read answers', () => {
    expect(new SignupAvailability().open()).toBeTrue();
  });

  it('reflects what the initializer sets', () => {
    const availability = new SignupAvailability();
    availability.set(false);
    expect(availability.open()).toBeFalse();
  });
});

describe('a refused signup when the read failed open', () => {
  it('says the same sentence the closed screen would have', () => {
    expect(describeAuthError({ code: 'signup_disabled' }, 'fallback')).toBe(SIGNUPS_CLOSED_MESSAGE);
  });
});
