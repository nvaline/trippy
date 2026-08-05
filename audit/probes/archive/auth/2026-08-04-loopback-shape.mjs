// Round-14 (auth lane) follow-up, 2026-08-04: characterising the F-134
// loopback exemption now that production has a real Site URL.
//
// The question this answers: the post-rollout run found production REJECTING
// `http://localhost:9999` while ACCEPTING `https://127.0.0.1:8080`,
// `http://[::1]:8080` and `http://127.0.0.2:8080`, and dev accepting all four.
// That looked like a new shape of F-134's drift. It is not — round 9 recorded
// the identical production behaviour (`http://localhost:3000/steal` rejected,
// IP literals accepted) when the Site URL was `sign-in-disabled.invalid`. This
// probe pins down the actual rule so future rounds can diff against a
// description instead of a list.
//
// Measured conclusion (2026-08-04, both projects, GoTrue v2.195.0):
//   * Any host that is a Go-parseable LOOPBACK IP LITERAL is accepted on any
//     scheme, any port, any path, regardless of Site URL or Redirect URLs —
//     the whole of 127.0.0.0/8, and ::1 in every spelling including the
//     IPv4-mapped ::ffff:127.0.0.1. This is `net.IP.IsLoopback()` behaviour.
//   * `localhost` BY NAME is accepted only when the Site URL's host is
//     `localhost`, and only on the Site URL's scheme. Dev qualifies; production
//     does not, and rejects even `http://localhost:3000` (its own old default).
//   * Everything else — 128.0.0.1, 126.255.255.255, ::2, 0.0.0.0, private
//     ranges, 169.254.169.254, `127.1`, trailing-dot and uppercase localhost —
//     falls back to the Site URL.
//
// Three verdicts, not two. Integer/hex host forms (http://2130706433:8080) get
// no Location header at all: Supabase's edge WAF returns a Cloudflare block
// page before GoTrue sees the request. An earlier ad-hoc classifier that only
// asked "is the Location the Site URL?" scored those as ACCEPTED, which was
// wrong — hence `blocked` below.
//
// Same read-only technique as 2026-08-04-redirect-boundary.mjs: an invalid
// token consumes nothing, creates nothing and sends no mail.

const PROJECTS = {
  production: 'https://mbbgexgpxcljjukjkgav.supabase.co',
  dev: 'https://iyajwrexifaeqqnkepvy.supabase.co',
};

const CANDIDATES = [
  // localhost by name, several ports — production's OLD Site URL was :3000
  'http://localhost:3000/x',
  'http://localhost:4200/x',
  'http://localhost:8080/x',
  'http://localhost/x',
  'https://localhost:8080/x',
  // IPv4 loopback /8 — boundaries of the range
  'http://127.0.0.0:8080/x',
  'http://127.0.0.1:8080/x',
  'http://127.0.0.1:3000/x',
  'http://127.0.0.1/x',
  'http://127.0.0.2:8080/x',
  'http://127.9.9.9:1234/x',
  'http://127.255.255.254:8080/x',
  'https://127.0.0.1:8080/x',
  // just outside the range
  'http://126.255.255.255:8080/x',
  'http://128.0.0.1:8080/x',
  // IPv6 loopback, every spelling
  'http://[::1]/x',
  'https://[::1]:9999/x',
  'http://[0:0:0:0:0:0:0:1]:8080/x',
  'http://[::ffff:127.0.0.1]:8080/x',
  'http://[::2]:8080/x',
  // shorthand Go's net.ParseIP does not accept
  'http://127.1:8080/x',
  // integer/hex host forms — blocked at the edge, never reach GoTrue
  'http://2130706433:8080/x',
  'http://0x7f000001:8080/x',
  // not loopback: private, wildcard, cloud metadata
  'http://0.0.0.0:8080/x',
  'http://10.0.0.5:8080/x',
  'http://192.168.1.10/x',
  'http://169.254.169.254/latest/meta-data',
  // trailing-dot and case tricks on the loopback name
  'http://localhost.:8080/x',
  'http://LOCALHOST:8080/x',
];

function originOf(u) {
  try {
    const p = new URL(u);
    return `${p.protocol}//${p.host}`;
  } catch {
    return null;
  }
}

for (const [name, base] of Object.entries(PROJECTS)) {
  console.log(`\n=== ${name} ===`);
  for (const candidate of CANDIDATES) {
    const url =
      `${base}/auth/v1/verify?token=bogus-audit-token-do-not-use` +
      `&type=magiclink&redirect_to=${encodeURIComponent(candidate)}`;
    const res = await fetch(url, { redirect: 'manual' });
    const loc = res.headers.get('location');

    let verdict;
    if (!loc) verdict = `blocked  (HTTP ${res.status}, no Location — edge WAF)`;
    else if (originOf(loc) === originOf(candidate)) verdict = 'ACCEPTED';
    else verdict = `fallback -> ${originOf(loc)}`;

    console.log(`${verdict.padEnd(46)} ${candidate}`);
  }
}
