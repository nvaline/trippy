import { coverGradient } from './experience-cover';

/**
 * The generated cover (F-086).
 *
 * What matters is not that it looks nice — a spec cannot judge that — but that
 * it is *stable*, *varied*, and *never unusable*. The failure mode of any
 * "random colour" design is the one unlucky combination that renders the text
 * over it invisible, and the constants in the module make that unreachable
 * rather than unlikely. These pin that it stays that way.
 */
describe('coverGradient', () => {
  it('is stable for an id, so a trip does not change colour between loads', () => {
    const id = 'b7c4e2a0-1111-4222-8333-444455556666';

    expect(coverGradient(id)).toBe(coverGradient(id));
  });

  it('gives different ids different colours', () => {
    // Not a guarantee of uniqueness — twelve hues collide by design — but the
    // hash must actually spread rather than returning one value.
    const ids = Array.from({ length: 40 }, (_, i) => `experience-${i}`);
    const distinct = new Set(ids.map(coverGradient));

    expect(distinct.size).toBeGreaterThan(5);
  });

  it('fixes saturation and lightness, so no id can produce an unreadable cover', () => {
    // The whole safety argument in one assertion: only the hue varies, so every
    // cover has the same weight behind the white text laid over it.
    const lightnesses = new Set<string>();
    const saturations = new Set<string>();

    for (let i = 0; i < 200; i++) {
      for (const [, sat, light] of coverGradient(`id-${i}`).matchAll(/hsl\(\d+(?:\.\d+)? (\d+)% (\d+)%\)/g)) {
        saturations.add(sat);
        lightnesses.add(light);
      }
    }

    expect([...saturations]).toEqual(['62']);
    expect([...lightnesses].sort()).toEqual(['34', '46']);
  });

  it('produces two related hues rather than two arbitrary ones', () => {
    // A gradient between two unrelated hues can pass through grey in the
    // middle, which reads as a rendering fault rather than a choice.
    for (let i = 0; i < 50; i++) {
      const hues = [...coverGradient(`id-${i}`).matchAll(/hsl\((\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
      expect(hues.length).withContext('two stops').toBe(2);

      const separation = Math.abs(hues[0] - hues[1]);
      const shortestWay = Math.min(separation, 360 - separation);
      expect(shortestWay).withContext(`id-${i}: ${hues.join(' / ')}`).toBe(42);
    }
  });

  it('is a CSS linear-gradient, not a URL', () => {
    // The point of the whole exercise: nothing is fetched, so nothing can be
    // slow, blocked, or someone else's photograph.
    const value = coverGradient('anything');

    expect(value.startsWith('linear-gradient(')).toBeTrue();
    expect(value).not.toContain('http');
  });
});
