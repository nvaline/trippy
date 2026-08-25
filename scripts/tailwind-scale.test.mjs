import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

/**
 * Every spacing/size utility a template uses must exist in this project's
 * Tailwind scale.
 *
 * Tailwind v4 generates any multiple of 0.25rem on demand. This project is on
 * **v3**, whose scale is fixed and whose half-steps stop at 3.5. The design
 * handoffs were written against v4, so `px-4.5` and `w-4.5` reached the
 * templates — and a class Tailwind does not know is not an error, it is
 * silently NOTHING. No padding, no width, no warning, no failing build.
 *
 * That shipped: the shopping list cards rendered their text flush against the
 * card border (the reported bug), and seven icons in chat and the timeline
 * rendered unsized. Sixteen dead classes across three templates, none of which
 * lint, `tsc`, the build, or any spec could see — the CSS simply was not there.
 *
 * The scale below is DERIVED, never listed: Tailwind's own default theme, plus
 * whatever `tailwind.config.js` extends. So adding `4.5` to the config is what
 * makes `px-4.5` legal here, and this guard keeps agreeing with the config
 * rather than with a copy of it.
 */
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const require = createRequire(import.meta.url);

const defaultTheme = require('tailwindcss/defaultTheme');
const config = require(join(ROOT, 'tailwind.config.js'));

/** The real scale: Tailwind's defaults, widened by the project's config. */
const scale = new Set([
  ...Object.keys(defaultTheme.spacing),
  ...Object.keys(config.theme?.extend?.spacing ?? {}),
]);

/**
 * Prefixes whose numeric values read from the spacing scale. Deliberately not
 * exhaustive — max-w/min-w carry their own named scales too, and a guard that
 * cries wolf gets deleted. These are the ones that are unambiguously spacing.
 */
const PREFIXES = [
  'p', 'px', 'py', 'pt', 'pr', 'pb', 'pl',
  'm', 'mx', 'my', 'mt', 'mr', 'mb', 'ml',
  'gap', 'gap-x', 'gap-y',
  'space-x', 'space-y',
  'inset', 'inset-x', 'inset-y', 'top', 'right', 'bottom', 'left',
  'w', 'h', 'size',
  'translate-x', 'translate-y',
];

/**
 * A utility with a plain numeric value. Skips arbitrary values (`px-[1.125rem]`
 * always works), fractions (`w-1/2` is a different scale) and named values
 * (`w-full`, `h-screen`, `p-px`).
 */
const PATTERN = new RegExp(
  String.raw`(?<![\w-])-?(${PREFIXES.join('|')})-(\d+(?:\.\d+)?)(?![\w./\[-])`,
  'g',
);

function templateFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...templateFiles(full));
    } else if (entry.endsWith('.html') || entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

/** Every (file, line, class, value) a scan finds — the guard's raw material. */
function scanForSpacingUtilities(source, file = '') {
  const found = [];
  source.split(/\r?\n/).forEach((line, index) => {
    for (const match of line.matchAll(PATTERN)) {
      found.push({ file, line: index + 1, utility: match[0], value: match[2] });
    }
  });
  return found;
}

test('the spacing scale is derived from Tailwind and the config, not copied', () => {
  // Guard the guard, half one: a scale that silently came back empty, or that
  // lost the defaults, would accept everything forever.
  assert.ok(scale.size > 20, `the derived scale looks empty: ${scale.size} keys`);
  assert.ok(scale.has('4'), 'the default scale is missing');
  assert.ok(scale.has('3.5'), "v3's half-steps are missing");
  assert.equal(scale.has('4.5'), true, 'tailwind.config.js should declare 4.5 — see its comment');
});

test('the scan finds utilities where they obviously are', () => {
  // Guard the guard, half two: a parse broken toward finding NOTHING demands
  // nothing and passes forever — the failure mode that matters.
  const sample = '<div class="px-4.5 mt-2 -mb-1.5 w-full h-[3px] gap-3 w-1/2 p-px">';
  const values = scanForSpacingUtilities(sample).map((f) => f.utility);
  assert.deepEqual(values.sort(), ['-mb-1.5', 'gap-3', 'mt-2', 'px-4.5'].sort());
});

test('every spacing utility used in a template exists in the scale', () => {
  const offenders = [];
  for (const file of templateFiles(join(ROOT, 'src'))) {
    const relative = file.slice(ROOT.length + 1).split(sep).join('/');
    for (const hit of scanForSpacingUtilities(readFileSync(file, 'utf8'), relative)) {
      if (!scale.has(hit.value)) {
        offenders.push(`${hit.file}:${hit.line}  ${hit.utility}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    'These classes emit NO CSS — Tailwind v3 has no such value. Either use a value ' +
      'in the scale, an arbitrary value (px-[1.125rem]), or declare it in ' +
      `tailwind.config.js's theme.extend.spacing:\n  ${offenders.join('\n  ')}`,
  );
});
