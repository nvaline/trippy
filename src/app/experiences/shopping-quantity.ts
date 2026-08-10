/**
 * Quantities and measurements on shopping items — the vocabulary, and how a
 * quantity reads.
 *
 * The `payment-links.ts` / `grocery-suggestions.ts` shape: no Angular, no
 * injection, so every shape a quantity can take is testable directly.
 *
 * The vocabulary is duplicated in exactly one other place — the
 * `shopping_items_unit_known` check constraint — and that is deliberate. The
 * constraint is the enforcement; this list is what the client will RENDER and
 * offer. If they disagree, the database wins and `toShoppingUnit` degrades to
 * null rather than the page breaking, which is the same contract every other
 * narrowing in `db-enums.ts` keeps.
 */

/** Which control group a unit belongs to — the `<optgroup>` labels. */
export type ShoppingUnitGroup = 'Weight' | 'Volume' | 'Packaging';

export interface ShoppingUnitSpec {
  readonly value: string;
  readonly group: ShoppingUnitGroup;
  /**
   * How it reads for more than one. Abbreviations do not pluralise — "2 lb"
   * is correct usage, and "2 gs" would be nonsense — so they repeat
   * themselves here rather than carrying a null that every call site would
   * have to branch on.
   */
  readonly plural: string;
}

export const SHOPPING_UNITS: readonly ShoppingUnitSpec[] = [
  { value: 'lb', group: 'Weight', plural: 'lb' },
  { value: 'oz', group: 'Weight', plural: 'oz' },
  { value: 'kg', group: 'Weight', plural: 'kg' },
  { value: 'g', group: 'Weight', plural: 'g' },
  { value: 'gal', group: 'Volume', plural: 'gal' },
  { value: 'qt', group: 'Volume', plural: 'qt' },
  { value: 'l', group: 'Volume', plural: 'l' },
  { value: 'ml', group: 'Volume', plural: 'ml' },
  { value: 'pack', group: 'Packaging', plural: 'packs' },
  { value: 'box', group: 'Packaging', plural: 'boxes' },
  { value: 'bag', group: 'Packaging', plural: 'bags' },
  { value: 'can', group: 'Packaging', plural: 'cans' },
  { value: 'bottle', group: 'Packaging', plural: 'bottles' },
  { value: 'bunch', group: 'Packaging', plural: 'bunches' },
  // Invariant, and the reason `plural` is a string rather than a boolean:
  // "2 dozens" is wrong, so it cannot be derived from the group.
  { value: 'dozen', group: 'Packaging', plural: 'dozen' },
];

export type ShoppingUnit = (typeof SHOPPING_UNITS)[number]['value'];

/** The groups in render order, each with its units — for the `<optgroup>`s. */
export const SHOPPING_UNIT_GROUPS: readonly { group: ShoppingUnitGroup; units: readonly ShoppingUnitSpec[] }[] = (
  ['Weight', 'Volume', 'Packaging'] as const
).map((group) => ({ group, units: SHOPPING_UNITS.filter((unit) => unit.group === group) }));

/**
 * How a quantity reads in front of an item name.
 *
 * `null` when there is no quantity, so a template can render the badge or the
 * "add one" affordance off this single call rather than re-deciding.
 *
 *   (null, null)   → null          → "bread"
 *   (12,   null)   → "12×"         → "12× eggs"
 *   (2.5,  'lb')   → "2.5 lb"      → "2.5 lb chicken breasts"
 *   (3,    'bag')  → "3 bags"      → "3 bags ice"
 *   (1,    'bag')  → "1 bag"
 *
 * A dangling unit (no quantity) renders as nothing rather than "lb": the
 * database refuses that combination outright, so reaching this branch means
 * something upstream is already wrong and the honest output is silence.
 */
export function formatQuantity(quantity: number | null, unit: string | null): string | null {
  if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }

  const amount = trimAmount(quantity);
  if (!unit) {
    // The multiplication sign, not a bare number: "12 eggs" reads as a name
    // fragment where "12× eggs" reads as a count.
    return `${amount}×`;
  }

  const spec = SHOPPING_UNITS.find((candidate) => candidate.value === unit);
  if (!spec) {
    // A unit this client does not know — a newer migration, an older bundle.
    // Show it verbatim rather than dropping the user's data on the floor.
    return `${amount} ${unit}`;
  }
  return `${amount} ${quantity === 1 ? spec.value : spec.plural}`;
}

/**
 * Trailing zeros gone: the database stores numeric(8,2), so a plain 2 comes
 * back as 2.00 and would otherwise render "2.00 lb chicken".
 */
function trimAmount(quantity: number): string {
  return String(Number(quantity.toFixed(2)));
}

/**
 * A typed quantity, or null for "no quantity" — which is what an empty field
 * means, and what a clear sends.
 *
 * Rejects everything the check constraint would: zero, negatives, anything
 * unparseable, and anything past the ceiling. The constraint remains the
 * enforcement; this exists so the refusal happens before a round trip.
 */
export function parseQuantity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  // Number('') is 0 and Number(' 2 ') is 2, so the blank check above has to
  // come first; Number('2abc') is NaN, which is the case this guards.
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || value > 9999) {
    return null;
  }
  // Two decimal places, matching the column, so the client never sends a
  // value the database will silently round underneath it.
  return Number(value.toFixed(2));
}
