// Every modal can be dismissed by tapping outside it.
//
// Run with `npm run test:scripts`, which is a CI step.
//
// Six of the app's ten modals had a click-to-dismiss backdrop and four did not,
// with nothing marking the difference as deliberate — including the
// edit-experience dialog, where the only way out was finding the Cancel button.
// The four were brought in line; this stops the split reopening, because the
// next modal will be written by copying whichever neighbour is nearest.
//
// A static check over the templates rather than a component spec: the ten
// modals live in four components behind ten different open conditions, and a
// spec per modal would be ten harnesses that each prove one thing. This proves
// the property for all of them, and for the eleventh that does not exist yet.
//
// What it cannot see: whether the handler actually closes anything. That is the
// component's business, and the modal's own specs cover it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app');

/** Every .html under src/app, so a modal in a new component is covered too. */
function templates(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return templates(full);
    return entry.endsWith('.html') ? [full] : [];
  });
}

/**
 * Each `appModal` in a file, paired with the overlay markup that precedes it.
 *
 * The overlay is everything back to the nearest `fixed inset-0` — the wrapper
 * every modal in this app opens with — which is where a dismiss backdrop has to
 * live to sit behind the panel.
 */
function modalsIn(source) {
  const found = [];
  let index = source.indexOf('appModal');
  while (index !== -1) {
    const overlayStart = source.lastIndexOf('fixed inset-0', index);
    // The panel's own tag: from the `<` before `appModal` to the `>` that
    // closes it. Captured separately because the class attribute usually sits
    // *after* the directive, so the overlay slice above — which stops at
    // `appModal` — never contains it. The first version of this test checked
    // the overlay and reported panels that plainly had `relative` as missing it.
    const tagStart = source.lastIndexOf('<', index);
    const tagEnd = source.indexOf('>', index);

    found.push({
      index,
      overlay: overlayStart === -1 ? '' : source.slice(overlayStart, index),
      panelTag: source.slice(tagStart, tagEnd === -1 ? index : tagEnd + 1),
      line: source.slice(0, index).split('\n').length,
    });
    index = source.indexOf('appModal', index + 1);
  }
  return found;
}

/**
 * Comments are stripped before anything is scanned.
 *
 * This file read prose as code until 2026-08-12: a template comment *explaining*
 * that `appModal` supplies the focus trap was counted as a modal, and then
 * failed for having no `class="relative"` — pointing at a line number inside a
 * paragraph of English. The reported defect was in the comment; the real one
 * was here.
 *
 * It is the sixth script in this repository to need exactly this change (the
 * others landed 2026-08-10, when `check:deploy` demanded a CSP entry for an
 * origin five files were explaining the removal of). House rule, worth keeping
 * in one sentence: **a guard that reads source must strip prose first.**
 *
 * Deliberately replaced with a newline per line rather than deleted, so the
 * line numbers in every failure message still point where a reader expects.
 */
function withoutComments(source) {
  return source.replace(/<!--[\s\S]*?-->/g, (block) => block.replace(/[^\n]/g, ''));
}

const modals = templates(SRC).flatMap((file) =>
  modalsIn(withoutComments(readFileSync(file, 'utf8'))).map((modal) => ({ ...modal, file })),
);

test('the app still has the modals this file exists to check', () => {
  // Guards the suite: a selector rename would otherwise make every assertion
  // below pass by finding nothing at all.
  assert.ok(modals.length >= 10, `expected at least 10 modals, found ${modals.length}`);
});

test('every modal has a backdrop that dismisses it', () => {
  for (const modal of modals) {
    const hasBackdropButton = /<button[^>]*/.test(modal.overlay) && modal.overlay.includes('absolute inset-0');
    const hasHandler = /\(click\)=/.test(modal.overlay);

    assert.ok(
      hasBackdropButton && hasHandler,
      `${modal.file}:${modal.line} — this modal has no click-to-dismiss backdrop.\n\n` +
        'Add one to its overlay, matching the pattern the other modals use:\n' +
        '  <button type="button" class="absolute inset-0 bg-black/40 cursor-default"\n' +
        '          aria-label="Close" (click)="yourCloseHandler()"></button>\n\n' +
        'A real <button>, not a div: it is the only reason the backdrop has an\n' +
        'accessible name, and Escape (which ModalDirective emits) is its keyboard pair.',
    );
  }
});

test('the panel stacks above its own backdrop', () => {
  // The failure this prevents is worse than the one above: a backdrop that is
  // `absolute inset-0` covers the whole overlay, so a panel without a stacking
  // context of its own sits UNDER it and the entire dialog stops responding to
  // clicks. Every panel in the app carries `relative` for this reason.
  for (const modal of modals) {
    if (!modal.overlay.includes('absolute inset-0')) continue;

    assert.ok(
      /class="[^"]*\brelative\b/.test(modal.panelTag),
      `${modal.file}:${modal.line} — the panel needs \`relative\` so it stacks above the ` +
        'absolute backdrop; without it the backdrop covers the dialog and swallows every click.',
    );
  }
});
