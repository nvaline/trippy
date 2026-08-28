// The form contract: what every form in the app owes a user who submits it wrong.
//
// Run with `npm run test:scripts` (node --test). It lives here rather than in a
// Karma spec because it reasons about *every template in the repo* at once, and
// the Karma suite bundles `src/` without filesystem access. It is in CI.
//
// ## Why this exists
//
// F-239: the itinerary add-event form submitted with
// `addItem(); itemForm.resetForm()`. The reset ran on the rejection paths too,
// so an entry the app was right to refuse came back as an empty form with no
// message — the user's reasonable reading was that the app had eaten it. It was
// the *third* instance of that exact pattern and the second to reach a user:
// `chat-composer.spec.ts` documents the first, and the ideas→itinerary form
// carried it under a comment reading "See ItineraryTabComponent.addItem".
//
// Three lanes and twenty-four audit rounds walked past it, because the defect
// lives in the interaction between a template expression and an early `return`
// in a method — neither is wrong alone, and no probe can see it, since nothing
// reaches the database. What existed instead was a spec scoped to *the
// composer* rather than to *the pattern*, and a note in the code auditor's file
// describing only the symptom the composer happened to have.
//
// So this file enforces the pattern, once, over all of `src/app`.
//
// ## What it enforces
//
// 1. **No self-clearing submit handler.** `(ngSubmit)="save(); form.resetForm()"`
//    cannot distinguish acceptance from refusal — the reset runs either way.
//    Clear the form on the success path, inside the method that knows.
// 2. **Every form is registered below.** A new form fails this test until
//    someone adds it, which is the moment to decide what its refusal does.
// 3. **The registry cannot rot.** An entry matching no form fails, so the list
//    cannot quietly become a shorter bar than the app.
// 4. **The uncovered count only goes down.** `UNCOVERED_BUDGET` is a ratchet,
//    not a target.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = 'src/app';

/**
 * Every `<form>` in the app, and how its **rejection** path is covered.
 *
 * `covered` names a spec that submits the form in a state it must refuse and
 * asserts the three obligations: the input survives, a message names what is
 * wrong, and the message is perceivable. `null` means nobody has exercised the
 * refusal — a to-do list for the ux lane, not a pass.
 *
 * Reactive forms (`[formGroup]`) start ahead: Angular's validators keep the
 * control values, and the templates render per-control messages. They are still
 * listed, because "the framework probably handles it" is what was assumed about
 * the template-driven ones.
 */
const AUTH = 'src/app/auth/auth-form-rejection.spec.ts';
const PHOTO = 'src/app/experiences/photo/photo-detail-form-rejection.spec.ts';
const IDEAS = 'src/app/experiences/ideas/ideas-form-rejection.spec.ts';
const PROFILE = 'src/app/profile/profile-form-rejection.spec.ts';

const FORMS = [
  { file: 'auth/login.component.html', what: 'sign in', covered: AUTH },
  { file: 'auth/signup.component.html', what: 'create an account', covered: AUTH },
  { file: 'auth/forgot-password.component.html', what: 'request a reset link', covered: AUTH },
  { file: 'auth/reset-password.component.html', what: 'set a new password', covered: AUTH },
  {
    file: 'auth/confirm-email.component.html',
    what: 'ask for a fresh confirmation link after a refused one',
    covered: 'src/app/auth/confirm-email.component.spec.ts',
  },
  {
    file: 'experiences/new/new-experience.component.html',
    what: 'create an experience',
    covered: 'src/app/experiences/new/new-experience-rejection.spec.ts',
  },
  {
    file: 'experiences/shell/experience-detail.component.html',
    what: 'edit an experience',
    covered: 'src/app/experiences/shell/experience-edit-form-rejection.spec.ts',
  },
  { file: 'experiences/photo/photo-detail.component.html', what: 'edit a caption', covered: PHOTO },
  { file: 'experiences/photo/photo-detail.component.html', what: 'edit a comment', covered: PHOTO },
  { file: 'experiences/photo/photo-detail.component.html', what: 'add a comment', covered: PHOTO },
  {
    file: 'experiences/itinerary/itinerary-tab.component.html',
    what: 'add an itinerary event',
    covered: 'src/app/experiences/itinerary/itinerary-add-form.spec.ts',
  },
  { file: 'experiences/ideas/ideas-tab.component.html', what: 'schedule an idea', covered: IDEAS },
  { file: 'experiences/ideas/ideas-tab.component.html', what: 'suggest an idea', covered: IDEAS },
  {
    file: 'experiences/expenses/expenses-tab.component.html',
    what: 'add an expense',
    covered: 'src/app/experiences/expenses/expenses-add-form.spec.ts',
  },
  {
    file: 'experiences/chat/chat-tab.component.html',
    what: 'send a chat message',
    covered: 'src/app/experiences/chat/chat-composer.spec.ts',
  },
  {
    file: 'profile/profile.component.html',
    what: 'save your name',
    covered: 'src/app/profile/profile-name-sheet.spec.ts',
  },
  { file: 'profile/profile.component.html', what: 'change the password', covered: PROFILE },
  {
    file: 'friends/friends.component.html',
    what: 'search for a friend',
    covered: 'src/app/friends/friends-search-rejection.spec.ts',
  },
  {
    file: 'experiences/shopping/shopping-tab.component.html',
    what: 'add a shopping list',
    covered: 'src/app/experiences/shopping/shopping-form-rejection.spec.ts',
  },
  {
    file: 'experiences/shopping/shopping-tab.component.html',
    what: 'add a shopping item',
    covered: 'src/app/experiences/shopping/shopping-form-rejection.spec.ts',
  },
  {
    file: 'experiences/travel/getting-there-tab.component.html',
    what: 'add a travel plan',
    covered: 'src/app/experiences/travel/getting-there-form-rejection.spec.ts',
  },
];

/**
 * How many forms may have an unexercised rejection path. **This number may only
 * go down.** Raising it to land a new form is the failure this ratchet exists
 * to make visible in review.
 *
 * It reached **0** on 2026-08-07, one day after it was set at 15. That makes the
 * ratchet strict from here: a new form arrives uncovered, and the only way to
 * land it is to write the spec. Every entry above answers the same three
 * questions — does the input survive, does the message name the problem, is the
 * message reachable — so the nearest existing file is a usable template.
 */
const UNCOVERED_BUDGET = 0;

/** Handlers that clear a form regardless of whether the submit was accepted. */
const SELF_CLEARING = /\b(resetForm|reset)\s*\(/;

function templates(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...templates(path));
    else if (entry.name.endsWith('.html')) out.push(path);
  }
  return out;
}

/**
 * House rule: a guard that reads source must strip prose first. A template
 * comment *mentioning* `<form>` is not a form — the dashboard's search box
 * carries exactly such a comment, explaining why it is deliberately not one.
 * Comments keep their newlines so the line numbers reported below stay true.
 */
function stripHtmlComments(source) {
  return source.replace(/<!--[\s\S]*?-->/g, (comment) => comment.replace(/[^\n]/g, ''));
}

/**
 * Every `<form …>` opening tag in the app, with its file, line and full tag
 * text. Tags wrap across lines, so this scans to the closing `>` rather than
 * reading line by line — the chat composer and the photo comment form both put
 * `(ngSubmit)` on the line after `<form`, which a line-wise grep would miss.
 */
function formTags() {
  const found = [];
  for (const path of templates(ROOT)) {
    const source = stripHtmlComments(readFileSync(path, 'utf8'));
    for (const match of source.matchAll(/<form\b/g)) {
      const end = source.indexOf('>', match.index);
      found.push({
        file: path.slice(`${ROOT}/`.length).replaceAll('\\', '/'),
        line: source.slice(0, match.index).split('\n').length,
        tag: source.slice(match.index, end + 1),
      });
    }
  }
  return found;
}

const tags = formTags();

test('the scan finds forms at all, so nothing below passes vacuously', () => {
  // Guards the test itself: a change to ROOT or to the tag regex that returns
  // nothing would make every assertion below trivially true.
  assert.ok(tags.length >= 15, `expected the app's forms, scanned ${tags.length}`);
});

test('a comment merely mentioning a form is not a form', () => {
  // Guards the stripper both ways: the mention is dropped, the real tag and
  // the line count survive.
  const stripped = stripHtmlComments('<!-- wrapping it in a <form> would -->\n<form (ngSubmit)="x()">');
  assert.equal([...stripped.matchAll(/<form\b/g)].length, 1);
  assert.equal(stripped.split('\n').length, 2);
});

test('no submit handler clears its own form', () => {
  // The F-239 pattern. A submit expression cannot know whether the method it
  // just called accepted the input, so anything it does afterwards happens on
  // the rejection path too — erasing both what the user typed and the message
  // explaining why it was refused.
  const offenders = tags
    .map((t) => ({ ...t, submit: t.tag.match(/\(ngSubmit\)="([^"]*)"/)?.[1] ?? '' }))
    .filter((t) => SELF_CLEARING.test(t.submit))
    .map((t) => `${ROOT}/${t.file}:${t.line} — (ngSubmit)="${t.submit}"`);

  assert.deepEqual(
    offenders,
    [],
    'a submit handler must not clear its own form; clear it on the success path inside the ' +
      `method that knows whether the submit was accepted (F-239):\n  ${offenders.join('\n  ')}`,
  );
});

test('every form in the app is registered in FORMS', () => {
  const registered = new Map();
  for (const f of FORMS) registered.set(f.file, (registered.get(f.file) ?? 0) + 1);

  const actual = new Map();
  for (const t of tags) actual.set(t.file, (actual.get(t.file) ?? 0) + 1);

  const missing = [];
  for (const [file, count] of actual) {
    const known = registered.get(file) ?? 0;
    if (count > known) missing.push(`${file}: ${count} form(s) in the template, ${known} registered`);
  }

  assert.deepEqual(
    missing,
    [],
    'a new form needs an entry in FORMS — which is the moment to decide what happens when a ' +
      `user submits it wrong:\n  ${missing.join('\n  ')}`,
  );
});

test('the registry has no entry for a form that no longer exists', () => {
  // Without this the list decays into a lower bar than the app: entries for
  // deleted forms would keep the counts satisfied while real forms went
  // unregistered. Same reasoning as the tap-target spec's exemption check.
  const actual = new Map();
  for (const t of tags) actual.set(t.file, (actual.get(t.file) ?? 0) + 1);

  const stale = [];
  for (const f of FORMS) {
    const count = actual.get(f.file) ?? 0;
    if (count === 0) stale.push(`${f.file} ("${f.what}") — no <form> in that template`);
  }
  const overRegistered = [];
  for (const [file, count] of new Map(FORMS.map((f) => [f.file, FORMS.filter((g) => g.file === f.file).length]))) {
    const found = actual.get(file) ?? 0;
    if (found > 0 && count > found) {
      overRegistered.push(`${file}: ${count} registered, ${found} in the template`);
    }
  }

  assert.deepEqual([...stale, ...overRegistered], []);
});

test('the number of forms with an unexercised rejection path only goes down', () => {
  const uncovered = FORMS.filter((f) => f.covered === null);

  assert.ok(
    uncovered.length <= UNCOVERED_BUDGET,
    `${uncovered.length} forms have no spec exercising their rejection path, over the budget of ` +
      `${UNCOVERED_BUDGET}. Cover the new one rather than raising the number:\n  ` +
      uncovered.map((f) => `${f.file} — ${f.what}`).join('\n  '),
  );
});

test('every named coverage spec exists', () => {
  // A renamed or deleted spec must not silently downgrade a form to uncovered
  // while the budget above still reports it as covered.
  const missing = FORMS.filter((f) => f.covered !== null)
    .filter((f) => {
      try {
        readFileSync(f.covered, 'utf8');
        return false;
      } catch {
        return true;
      }
    })
    .map((f) => `${f.file} names ${f.covered}, which does not exist`);

  assert.deepEqual(missing, []);
});
