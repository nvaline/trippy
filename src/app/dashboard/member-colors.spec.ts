import { MEMBER_COLOR_PALETTES, blockColorForId, colorForId } from './experience';

/**
 * The member palette, measured against WCAG AA rather than described.
 *
 * There were two palettes until 2026-08-07: avatars at `-500`, and a parallel
 * `-700` set added by F-231 for "surfaces that put text on the color rather
 * than a two-letter initial". This spec used to assert that the avatar shades
 * *fail* AA, and treat that as the justification for the second palette.
 *
 * That was the wrong reading, and F-087 is the correction: a two-letter initial
 * **is** text — at 9–11px it is the smallest text in the app — so the palette
 * behind it needs the same 4.5:1 the event blocks needed. The two palettes are
 * now one, at `-700`.
 *
 * The ratios are computed from Tailwind's hex values rather than restated from
 * a comment, so re-tuning a hue redoes the arithmetic here instead of
 * inheriting a number nobody checked.
 */

/** Tailwind 3.4 values for the eight hues in use, plus the shades ruled out. */
const TAILWIND: Record<string, string> = {
  'bg-indigo-700': '#4338ca',
  'bg-emerald-700': '#047857',
  'bg-amber-700': '#b45309',
  'bg-rose-700': '#be123c',
  'bg-sky-700': '#0369a1',
  'bg-violet-700': '#6d28d9',
  'bg-teal-700': '#0f766e',
  'bg-orange-700': '#c2410c',
  // Kept so the rejected alternatives stay measurable, not remembered.
  'bg-amber-500': '#f59e0b',
  'bg-amber-600': '#d97706',
  'bg-indigo-500': '#6366f1',
};

/** WCAG 2.1 relative luminance. */
function luminance(hex: string): number {
  const channel = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast of pure white against a background. */
function contrastWithWhite(className: string): number {
  const hex = TAILWIND[className];
  if (!hex) {
    throw new Error(`no Tailwind value recorded for ${className} — add it before asserting on it`);
  }
  return 1.05 / (luminance(hex) + 0.05);
}

describe('member colors', () => {
  it('carries white text at AA on every shade', () => {
    const failing = MEMBER_COLOR_PALETTES.avatar
      .map((c) => ({ c, ratio: contrastWithWhite(c) }))
      .filter(({ ratio }) => ratio < 4.5);

    expect(failing)
      .withContext(failing.map(({ c, ratio }) => `${c} ${ratio.toFixed(2)}:1`).join(', '))
      .toEqual([]);
  });

  it('records amber as the tightest of the eight, so a re-tune knows what to protect', () => {
    const ratios = MEMBER_COLOR_PALETTES.avatar.map((c) => contrastWithWhite(c));
    const worst = Math.min(...ratios);

    expect(MEMBER_COLOR_PALETTES.avatar[ratios.indexOf(worst)]).toBe('bg-amber-700');
    expect(worst).toBeGreaterThan(4.5);
    expect(worst).toBeLessThan(5.5); // clears AA with little room — don't lighten it
  });

  it('keeps the rejected shades rejected, with the arithmetic attached', () => {
    // The tempting middle ground fails too, which is the non-obvious part: -600
    // looks dark enough and isn't. Recorded so the next person who thinks "-700
    // is heavy, try -600" has the number in front of them.
    expect(contrastWithWhite('bg-amber-500')).toBeLessThan(4.5);
    expect(contrastWithWhite('bg-amber-600')).toBeLessThan(4.5);
    // Even the best of the old avatar palette missed — the audit measured this
    // one, called it marginal, and did not check the other seven (F-231).
    expect(contrastWithWhite('bg-indigo-500')).toBeLessThan(4.5);
  });

  it('gives one member one color everywhere', () => {
    // blockColorForId is now an alias. The two used to differ by shade, and a
    // member showing two colors on one screen would be the visible symptom of
    // that split coming back.
    for (const id of ['abc', 'a-user-uuid', '', 'zzzzzzzz']) {
      expect(blockColorForId(id)).toBe(colorForId(id));
    }
  });

  it('is stable for a given id, so a member keeps their color across loads', () => {
    expect(colorForId('a-user-uuid')).toBe(colorForId('a-user-uuid'));
    expect(MEMBER_COLOR_PALETTES.avatar).toContain(colorForId('anything'));
  });
});
