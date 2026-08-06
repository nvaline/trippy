// F-180. Nothing the browser experiences left the device.
//
// `AppErrorHandler` was `console.error` and nothing else, and the CSP carried no
// reporting endpoint — so an exception and a CSP violation were equally
// invisible. That is not theoretical: launch day shipped a production-only
// Beasties transform the CSP blocked, and the live site served unstyled for
// roughly an hour with real signups happening. No JS threw, so an exception
// reporter alone would also have said nothing; every page load emitted a CSP
// violation that died in the user's console. Detection was a person looking at
// the site.
//
// This is a floor, not a monitoring product. Reports land in the Netlify
// function log, which has no alerting and no retention guarantee — so it
// answers "what happened?" during an incident, not "is something happening
// right now?". Replacing it with a real service (and a `report-to` group
// pointing at that service instead) is the remaining half; see docs/monitoring.md.
//
// Two things this endpoint must not become, both of which are why it is
// deliberately boring:
//
//   - a data leak. It is public and unauthenticated by necessity (the browser
//     posts CSP reports with no credentials), so it must never receive
//     anything sensitive. The client sanitises before sending — see
//     src/app/core/error-reporter.ts, which strips URL fragments, where this
//     app's auth tokens live. This side re-truncates rather than trusting that.
//   - an amplifier. Anyone can post to it, so payloads are capped and nothing
//     is echoed back to the caller.

const MAX_BODY_BYTES = 16 * 1024;
const MAX_FIELD_CHARS = 1000;

/** Truncate and flatten anything the client sent into a log-safe scalar. */
function scalar(value) {
  if (value == null) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > MAX_FIELD_CHARS ? `${text.slice(0, MAX_FIELD_CHARS)}…[truncated]` : text;
}

/**
 * Strip anything credential-shaped from a URL.
 *
 * Belt to the client's braces: Supabase delivers access and recovery tokens in
 * the URL *fragment*, and a `document.referrer` or a `blocked-uri` can carry a
 * query string. Fragments never reach a server on their own, but a CSP report
 * body is JSON the browser composed, and clients can send anything at all.
 */
function safeUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  // Non-URL CSP keywords ("inline", "eval", "data") pass through unchanged.
  if (!value.includes('://')) return scalar(value);
  try {
    const url = new URL(value);
    return scalar(`${url.origin}${url.pathname}`);
  } catch {
    return null;
  }
}

export default async function handler(request) {
  // 204 rather than 405: a browser posting a CSP report ignores the response,
  // and answering anything with a body invites use as a reflector.
  if (request.method !== 'POST') {
    return new Response(null, { status: 204 });
  }

  let raw;
  try {
    raw = await request.text();
  } catch {
    return new Response(null, { status: 204 });
  }
  if (!raw || raw.length > MAX_BODY_BYTES) {
    return new Response(null, { status: 204 });
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response(null, { status: 204 });
  }

  const userAgent = scalar(request.headers.get('user-agent'));
  const at = new Date().toISOString();

  // Three shapes arrive here: the legacy `report-uri` body ({"csp-report":{…}}),
  // the Reporting API's `report-to` body (an array of {type, body}), and our own
  // client errors. Normalising them keeps the log greppable.
  const reports = Array.isArray(body) ? body : [body];

  for (const entry of reports) {
    const cspLegacy = entry?.['csp-report'];
    const reportingApi = entry?.type === 'csp-violation' ? entry.body : null;
    const csp = cspLegacy ?? reportingApi;

    if (csp) {
      console.warn(
        '[trippy][csp-violation]',
        JSON.stringify({
          at,
          userAgent,
          documentUrl: safeUrl(csp['document-uri'] ?? csp.documentURL),
          directive: scalar(csp['violated-directive'] ?? csp.effectiveDirective),
          blockedUrl: safeUrl(csp['blocked-uri'] ?? csp.blockedURL),
          sample: scalar(csp['script-sample'] ?? csp.sample),
          disposition: scalar(csp.disposition),
        }),
      );
      continue;
    }

    if (entry?.kind === 'client-error') {
      console.error(
        '[trippy][client-error]',
        JSON.stringify({
          at,
          userAgent,
          release: scalar(entry.release),
          name: scalar(entry.name),
          message: scalar(entry.message),
          stack: scalar(entry.stack),
          route: safeUrl(entry.route),
        }),
      );
      continue;
    }

    console.warn('[trippy][unrecognised-report]', JSON.stringify({ at, userAgent }));
  }

  return new Response(null, { status: 204 });
}

export const config = { path: '/api/report' };
