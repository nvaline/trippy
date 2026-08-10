/**
 * What an experience shows when nobody has chosen a cover photo (F-086).
 *
 * Until now that was `https://picsum.photos/seed/<id>/600/450` — an unrelated
 * stranger's photograph, fetched from a third party, with the experience's id
 * in the URL, on every dashboard load. It also kept two `img-src` entries alive
 * in the CSP for no other purpose.
 *
 * A generated gradient instead: zero requests, nothing to fail, and it reads as
 * designed rather than as a missing image. The pair of hues comes from the id
 * the same way member avatar colours do, so a trip's colour is stable across
 * loads and devices without anything being stored.
 *
 * Pure and dependency-free, like `payment-links.ts`, so every property below is
 * testable without a TestBed.
 */

/**
 * The hue wheel, sampled at twelve points.
 *
 * Twelve rather than the eight of the member palette: covers are large and
 * often several to a screen, so neighbouring trips wanting distinguishable
 * colours matters more here than it does for a 32px avatar.
 */
const COVER_HUES = 12;

/**
 * Saturation and lightness are FIXED, and that is what keeps this from
 * producing an occasional unusable cover. Only the hue varies, so every
 * generated cover has the same weight and the same contrast against the white
 * text laid over it — the failure mode of "random colour" designs is the one
 * unlucky combination that renders text invisible, and a constant here makes
 * that unreachable rather than unlikely.
 */
const SATURATION = 62;
const LIGHTNESS_FROM = 46;
const LIGHTNESS_TO = 34;

/** The same hash `colorForId` uses, so identity is derived one way in this app. */
function hashOf(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * A CSS `linear-gradient` for an experience id — the value for a
 * `background-image`.
 *
 * The second hue is offset rather than random so the two are related: a
 * gradient between two arbitrary hues can cross grey in the middle, which looks
 * like a rendering fault rather than a choice.
 */
export function coverGradient(id: string): string {
  const hash = hashOf(id);
  const from = (hash % COVER_HUES) * (360 / COVER_HUES);
  const to = (from + 42) % 360;
  return (
    `linear-gradient(135deg, hsl(${from} ${SATURATION}% ${LIGHTNESS_FROM}%) 0%, ` +
    `hsl(${to} ${SATURATION}% ${LIGHTNESS_TO}%) 100%)`
  );
}
