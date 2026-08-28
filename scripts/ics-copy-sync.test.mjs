// The ICS builder exists twice, and this is what makes that safe.
//
// `src/app/experiences/itinerary/itinerary-ics.ts` is the canonical copy — the item
// modal's "Add to calendar" bundles it. The `itinerary-feed` Edge Function
// serves the same format from Deno, which cannot import across the repo into
// `src/`, so it carries a physical copy. Two implementations of RFC 5545
// escaping and folding WILL drift the first time one is edited, and a drifted
// feed fails inside Google's poller where nobody sees it.
//
// So: byte-for-byte identical, enforced here — the db:check-sync philosophy
// applied to code. Edit the src copy, `cp` it over the function's, and this
// stays green. The Karma spec suite exercises the src copy; identity is what
// extends that coverage to the function's.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const CANONICAL = 'src/app/experiences/itinerary/itinerary-ics.ts';
const COPY = 'supabase/functions/itinerary-feed/ics.ts';

/** Line endings excepted: git checks out CRLF on Windows and LF on the Mac. */
function normalized(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
}

test('the Edge Function serves the same ICS builder the app bundles', () => {
  assert.equal(
    normalized(COPY),
    normalized(CANONICAL),
    `${COPY} has drifted from ${CANONICAL} — edit the src copy and cp it over the function's`,
  );
});

test('the shared module stays dependency-free, which is what makes the copy possible', () => {
  // An import in the canonical file would bundle fine for Angular and break
  // only at function deploy — or worse, resolve to something different in
  // Deno. Refuse it at the source.
  const source = normalized(CANONICAL);
  assert.ok(!/^\s*import /m.test(source), `${CANONICAL} must not import anything`);
});
