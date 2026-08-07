import { MEMBER_COLOR_PALETTES, blockColorForId, colorForId } from './experience';

/**
 * The two member palettes, and the contrast claim F-231 rests on.
 *
 * The itinerary's event blocks put white *text* on a member's color. On the
 * `-500` shades the avatars use, that fails WCAG AA on every entry — the audit
 * measured indigo at 4.47:1 and called it marginal, not realising indigo is the
 * best of the eight and amber is 2.15:1. So text-bearing surfaces use a
 * parallel `-700` palette.
 *
 * These specs compute the ratios from Tailwind's own hex values rather than
 * restating numbers a comment claims, so the day someone re-tunes a hue the
 * arithmetic is redone here instead of being inherited.
 */

/** Tailwind 3.4 palette values for the eight hues, at the two shades in use. */
const TAILWIND: Record<string, string> = {
  'bg-indigo-500': '#6366f1',
  'bg-emerald-500': '#10b981',
  'bg-amber-500': '#f59e0b',
  'bg-rose-500': '#f43f5e',
  'bg-sky-500': '#0ea5e9',
  'bg-violet-500': '#8b5cf6',
  'bg-teal-500': '#14b8a6',
  'bg-orange-500': '#f97316',
  'bg-indigo-700': '#4338ca',
  'bg-emerald-700': '#047857',
  'bg-amber-700': '#b45309',
  'bg-rose-700': '#be123c',
  'bg-sky-700': '#0369a1',
  'bg-violet-700': '#6d28d9',
  'bg-teal-700': '#0f766e',
  'bg-orange-700': '#c2410c',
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

describe('member color palettes', () => {
  it('pairs every avatar color with a block color of the same hue', () => {
    // Derived-by-replacement would be invisible to Tailwind's JIT, so the two
    // arrays are literal — which means nothing but this spec keeps them aligned.
    const { avatar, block } = MEMBER_COLOR_PALETTES;
    expect(block.length).toBe(avatar.length);
    expect(block.map((c) => c.replace('-700', ''))).toEqual(avatar.map((c) => c.replace('-500', '')));
  });

  it('gives one member the same hue in both palettes', () => {
    for (const id of ['abc', 'a-user-uuid', '', 'zzzzzzzz']) {
      expect(blockColorForId(id).replace('-700', '')).toBe(colorForId(id).replace('-500', ''));
    }
  });

  it('confirms white text fails AA on every avatar shade — which is why block colors exist', () => {
    const failing = MEMBER_COLOR_PALETTES.avatar.filter((c) => contrastWithWhite(c) < 4.5);
    expect(failing.length)
      .withContext('if an avatar shade now passes, the F-231 rationale needs revisiting')
      .toBe(MEMBER_COLOR_PALETTES.avatar.length);
  });

  it('carries white text at AA on every block shade', () => {
    const failing = MEMBER_COLOR_PALETTES.block
      .map((c) => ({ c, ratio: contrastWithWhite(c) }))
      .filter(({ ratio }) => ratio < 4.5);

    expect(failing)
      .withContext(failing.map(({ c, ratio }) => `${c} ${ratio.toFixed(2)}:1`).join(', '))
      .toEqual([]);
  });

  it('records amber as the tightest of the eight, so a re-tune knows what to protect', () => {
    const ratios = MEMBER_COLOR_PALETTES.block.map((c) => contrastWithWhite(c));
    const worst = Math.min(...ratios);
    const worstColor = MEMBER_COLOR_PALETTES.block[ratios.indexOf(worst)];

    expect(worstColor).toBe('bg-amber-700');
    expect(worst).toBeGreaterThan(4.5);
    expect(worst).toBeLessThan(5.5); // it clears AA, with little room — don't lighten it
  });
});
