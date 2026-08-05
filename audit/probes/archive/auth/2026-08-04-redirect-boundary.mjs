// Round-14 (auth lane) redirect-boundary measurement, 2026-08-04.
//
// One-shot evidence for F-118's rollout verification and F-134's third data
// point. NOT a suite probe: it talks to *production* GoTrue, which suite probes
// must never do.
//
// Technique (read-only): GET /auth/v1/verify with a deliberately invalid token.
// GoTrue decides the redirect target *before* it validates the token, so the
// Location header names the allow-list's answer:
//   - Location origin == candidate origin  -> the candidate was ACCEPTED
//   - Location origin == Site URL          -> the candidate was REJECTED, and
//                                             the landing names the Site URL
// An invalid token consumes nothing, creates nothing and sends no mail.
//
// Usage: node audit/probes/archive/auth/2026-08-04-redirect-boundary.mjs

const PROJECTS = {
  production: 'https://mbbgexgpxcljjukjkgav.supabase.co',
  dev: 'https://iyajwrexifaeqqnkepvy.supabase.co',
};

const CANDIDATES = {
  production: [
    // the live origin, and the shapes a real link uses
    'https://itrippy.net/',
    'https://itrippy.net/dashboard',
    'https://itrippy.net/login?returnUrl=%2Fexperiences%2Fabc%2Fchat',
    'https://itrippy.net/reset-password',
    // host-shaped near-misses
    'https://www.itrippy.net/',
    'https://itrippy.netlify.app/',
    'https://evil.itrippy.net/x',
    'https://itrippy.net.attacker.example/x',
    'https://itrippy.net@evil.example/x',
    // scheme / port variants of the right host
    'http://itrippy.net/',
    'https://itrippy.net:8443/x',
    // loopback — the F-134 anomaly
    'http://localhost:9999/steal',
    'https://127.0.0.1:8080/x',
    'http://[::1]:8080/x',
    'http://127.0.0.2:8080/x',
    'http://127.0.0.1.attacker.example/x',
    // unrelated origin
    'https://evil.example/steal',
  ],
  dev: [
    'http://localhost:4200/',
    'http://localhost:4200/dashboard?x=1',
    'http://localhost:9999/steal',
    'https://127.0.0.1:8080/x',
    'http://[::1]:8080/x',
    'http://127.0.0.2:8080/x',
    'https://itrippy.net/',
    'http://evil.localhost:4200/x',
    'https://evil.example/steal',
  ],
};

function originOf(u) {
  try {
    const p = new URL(u);
    return `${p.protocol}//${p.host}`;
  } catch {
    return '(unparseable) ' + u;
  }
}

async function measure(base, candidate) {
  const url =
    `${base}/auth/v1/verify?token=bogus-audit-token-do-not-use` +
    `&type=magiclink&redirect_to=${encodeURIComponent(candidate)}`;
  const res = await fetch(url, { redirect: 'manual' });
  const loc = res.headers.get('location') ?? '(none)';
  return { status: res.status, location: loc };
}

for (const [name, base] of Object.entries(PROJECTS)) {
  console.log(`\n=== ${name} — ${base} ===`);
  const rows = [];
  for (const candidate of CANDIDATES[name]) {
    const { status, location } = await measure(base, candidate);
    const accepted = originOf(location) === originOf(candidate);
    rows.push({ candidate, status, accepted: accepted ? 'ACCEPTED' : 'fallback', location });
    console.log(
      `${accepted ? 'ACCEPTED ' : 'fallback '} ${status}  ${candidate}\n            -> ${location}`,
    );
  }
  const fallbacks = new Set(
    rows.filter((r) => r.accepted === 'fallback').map((r) => originOf(r.location)),
  );
  console.log(`  Site URL implied by fallbacks: ${[...fallbacks].join(', ') || '(none observed)'}`);
}
