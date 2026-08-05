#!/usr/bin/env node
// One-shot evidence for the production lane's 2026-08-04 delta round, taken
// against the live Netlify deploy at https://itrippy.net a few hours after
// launch. Read-only: every request is a GET or HEAD against a public endpoint,
// nothing is written anywhere and no mail is sent.
//
// Archive, not a suite: the chunk names below are the ones that were live on
// 2026-08-04 and will rot with the next deploy. What should be re-runnable is a
// *rule* ("a nonexistent .js path must not answer 200 text/html"), and that
// belongs in a suite only once someone commits to keeping it passing.
//
//   node audit/probes/archive/production/2026-08-04-launch-surface.mjs
//
// Findings this backs: F-181 (stale chunk after deploy), F-183 (cache policy),
// F-184 (context bleed), F-171 (what the uptime workflow can and cannot see),
// F-168 (DMARC still absent).

import { promises as dns } from 'node:dns';

const APEX = 'https://itrippy.net';
const PROD_SUPABASE = 'https://mbbgexgpxcljjukjkgav.supabase.co';
// The publishable key that already ships in the bundle; identifies the project,
// grants nothing (audit/ACCEPTED.md).
const PUBLISHABLE = 'sb_publishable_8fMvSPx1myYVRW7nF7M5Sw_x_--TAWO';

// Built from commit 09316e9 — the deploy that was live on itrippy.net earlier
// on 2026-08-04, before the reactions merge (be9a7a1) replaced it.
const PREVIOUS_DEPLOY_CHUNKS = ['main-6V42CWBM.js', 'chunk-FM3HJAJR.js'];

const log = (label, value) => console.log(`  ${label.padEnd(42)} ${value}`);

async function head(url) {
  const res = await fetch(url, { redirect: 'manual' });
  await res.arrayBuffer();
  return res;
}

async function main() {
  console.log('\n1. Security headers on the apex');
  {
    const res = await head(`${APEX}/`);
    log('status', res.status);
    for (const h of [
      'content-security-policy',
      'x-content-type-options',
      'x-frame-options',
      'referrer-policy',
      'permissions-policy',
      'strict-transport-security',
    ]) {
      const v = res.headers.get(h);
      log(h, v ? (v.length > 60 ? `${v.slice(0, 57)}…` : v) : 'ABSENT');
    }
    const csp = res.headers.get('content-security-policy') ?? '';
    log('csp names the dev Supabase project', String(csp.includes('iyajwrexifaeqqnkepvy')));
    log('csp has report-uri / report-to', String(/report-(uri|to)/.test(csp)));
  }

  console.log('\n2. Cache policy on content-hashed assets (F-183)');
  {
    const index = await (await fetch(`${APEX}/`)).text();
    const assets = [...index.matchAll(/(?:href|src)="((?:styles|main|polyfills|chunk)-[^"]+)"/g)]
      .map((m) => m[1])
      .slice(0, 3);
    for (const a of assets) {
      const res = await head(`${APEX}/${a}`);
      log(a, `${res.status}  cache-control: ${res.headers.get('cache-control')}`);
    }
  }

  console.log('\n3. Assets from the PREVIOUS deploy (F-181)');
  for (const chunk of PREVIOUS_DEPLOY_CHUNKS) {
    const res = await head(`${APEX}/${chunk}`);
    log(chunk, `${res.status}  ${res.headers.get('content-type')}`);
  }

  console.log('\n4. SPA fallback swallows every unknown path (F-181, same cause)');
  for (const p of ['robots.txt', 'sitemap.xml', 'nope-123.js', 'dashboard']) {
    const res = await head(`${APEX}/${p}`);
    log(`/${p}`, `${res.status}  ${res.headers.get('content-type')}`);
  }

  console.log('\n5. What the uptime workflow probes (F-171)');
  {
    const withKey = await fetch(`${PROD_SUPABASE}/auth/v1/health`, {
      headers: { apikey: PUBLISHABLE },
    });
    log('auth/v1/health with apikey', `${withKey.status}  ${(await withKey.text()).slice(0, 60)}`);
    const withoutKey = await head(`${PROD_SUPABASE}/auth/v1/health`);
    log('auth/v1/health without apikey', `${withoutKey.status}  (the bug fixed in 9b9ff56)`);

    // The data path the app actually depends on, which the workflow never touches.
    const rest = await fetch(`${PROD_SUPABASE}/rest/v1/profiles?select=id&limit=1`, {
      headers: { apikey: PUBLISHABLE, Authorization: `Bearer ${PUBLISHABLE}` },
    });
    log('rest/v1 reachable (unchecked by uptime)', `${rest.status}  ${await rest.text()}`);
  }

  console.log('\n6. Origins that serve the production app (F-184)');
  for (const origin of ['https://www.itrippy.net', 'https://itrippy.netlify.app']) {
    const res = await head(`${origin}/`);
    log(origin, `${res.status}  ${res.headers.get('location') ?? 'serves the app'}`);
  }

  console.log('\n7. Sender DNS (F-168)');
  for (const [label, name] of [
    ['DKIM  resend._domainkey', 'resend._domainkey.itrippy.net'],
    ['SPF   send', 'send.itrippy.net'],
    ['DMARC _dmarc', '_dmarc.itrippy.net'],
  ]) {
    try {
      const txt = await dns.resolveTxt(name);
      log(label, txt.flat().join('').slice(0, 60) || 'present');
    } catch (err) {
      log(label, err.code);
    }
  }

  console.log('');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
