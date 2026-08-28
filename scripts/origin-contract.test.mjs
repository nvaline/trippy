import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * What the origin serves that is not the app (F-250, F-194).
 *
 * Every file this checks was, until 2026-08-11, **absent and indistinguishable
 * from present**: `/robots.txt`, `/sitemap.xml` and `/.well-known/*` all
 * answered 200 with 5,603 bytes of app shell, courtesy of `_redirects`' final
 * catch-all. That is the failure mode worth designing a test around — not "the
 * file is wrong" but "nothing can tell the file apart from its own absence".
 *
 * Two of the assertions here are about crawling. The rest are about coherence
 * between three files that have no reason to agree unless something checks:
 * `robots.txt` forbids paths, `sitemap.xml` advertises them, and
 * `app.routes.ts` decides which ones exist at all. A sitemap listing a URL its
 * own robots file disallows is self-contradictory and would be found by a
 * Search Console report months later, if ever.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO = join(HERE, '..');

const robots = readFileSync(join(REPO, 'public', 'robots.txt'), 'utf8');
const sitemap = readFileSync(join(REPO, 'public', 'sitemap.xml'), 'utf8');
const redirects = readFileSync(join(REPO, 'public', '_redirects'), 'utf8');
const routesSource = readFileSync(join(REPO, 'src', 'app', 'app.routes.ts'), 'utf8');

const ORIGIN = 'https://itrippy.net';

/** Directive lines only — a `#` comment naming a path must not read as one. */
function directives(name) {
  return robots
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('#'))
    .filter((line) => line.toLowerCase().startsWith(`${name.toLowerCase()}:`))
    .map((line) => line.slice(name.length + 1).trim());
}

const disallowed = directives('Disallow');
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());

/** The top-level `path:` values the router declares. */
const declaredPaths = new Set(
  [...routesSource.matchAll(/^\s*path: '([^']*)'/gm)].map((m) => m[1]),
);

test('invite tokens are not crawlable', () => {
  // The one assertion in this file that is about security rather than SEO, and
  // the reason robots.txt is not merely an SEO chore. A /join/<token> URL is a
  // bearer capability: whoever holds it can join the trip and read everything
  // in it. Those links get pasted into group chats, and some clients follow
  // what they are given.
  assert.ok(
    disallowed.some((path) => path === '/join/' || path === '/join'),
    'robots.txt does not Disallow /join/ — invite tokens are bearer capabilities',
  );
});

test('the signed-in surfaces are disallowed', () => {
  for (const path of ['/dashboard', '/profile', '/experiences/', '/reset-password', '/auth/', '/demo']) {
    assert.ok(
      disallowed.includes(path),
      `robots.txt does not Disallow ${path}`,
    );
  }
});

test('the public pages are NOT disallowed', () => {
  // The failure this prevents is a blanket `Disallow: /`, which is one
  // character from correct and would delist the whole site. The legal pages
  // matter for a second reason: a store listing and third-party integrations
  // both require a publicly fetchable policy URL.
  for (const path of ['/', '/privacy', '/terms']) {
    assert.ok(
      !disallowed.includes(path),
      `robots.txt disallows ${path}, which must stay crawlable`,
    );
  }
});

test('robots.txt points at the sitemap, absolutely', () => {
  // The Sitemap directive is the one line in the file that must be a full URL —
  // a relative path is ignored, silently.
  assert.deepEqual(directives('Sitemap'), [`${ORIGIN}/sitemap.xml`]);
});

test('the sitemap lists absolute URLs on this origin', () => {
  assert.ok(sitemapUrls.length > 0, 'sitemap.xml declares no <loc> at all');
  for (const url of sitemapUrls) {
    assert.ok(url.startsWith(`${ORIGIN}/`), `${url} is not an absolute URL on ${ORIGIN}`);
  }
});

test('the sitemap never advertises what robots.txt forbids', () => {
  // Nothing else here would notice. The two files are written by hand, months
  // apart, and only ever read by machines that do not compare them.
  for (const url of sitemapUrls) {
    const path = url.slice(ORIGIN.length);
    for (const rule of disallowed) {
      assert.ok(
        !(rule !== '/' && path.startsWith(rule)),
        `sitemap.xml lists ${path}, which robots.txt disallows via "${rule}"`,
      );
    }
  }
});

test('every sitemap URL is a route that exists', () => {
  // A sitemap advertising a 404 is worse than no sitemap: it is a claim, and a
  // crawler will act on it. Routes are the source of truth for what is real.
  for (const url of sitemapUrls) {
    const path = url.slice(ORIGIN.length).replace(/^\//, '').replace(/\/$/, '');
    assert.ok(
      declaredPaths.has(path),
      `sitemap.xml lists /${path}, which is not a path in src/app/app.routes.ts`,
    );
  }
});

test('an absent .well-known file 404s instead of impersonating itself', () => {
  // F-194. Without this rule the catch-all answers with the app shell at 200,
  // and _headers relabels it as application/json — a file that does not exist,
  // served as HTML pretending to be JSON. Association proofs fail closed when
  // absent; a malformed one is diagnosed completely differently.
  const rules = redirects
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'));

  assert.ok(
    rules.some((line) => /^\s*\/\.well-known\/\*\s+\S+\s+404\s*$/.test(line)),
    'public/_redirects has no `/.well-known/*  /index.html  404` rule',
  );
});

test('the catch-all is never forced', () => {
  // A `!` on any rewrite makes it shadow real files, which would undo every
  // shadowing this file depends on — robots.txt, sitemap.xml and any future
  // .well-known file would all go back to serving the app shell.
  for (const line of redirects.split('\n')) {
    if (line.trimStart().startsWith('#')) continue;
    assert.ok(!/\b200!\s*$/.test(line.trim()), `forced rewrite in _redirects: ${line.trim()}`);
  }
});
