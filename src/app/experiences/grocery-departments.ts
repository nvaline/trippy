import { GROCERY_BY_DEPARTMENT } from './grocery-suggestions';

/**
 * Which aisle a shopping item belongs to, so Shop can group by department.
 *
 * Derived from the bundled vocabulary rather than stored on the row, and that
 * is a decision. The vocabulary already carried the departments as section
 * comments — the knowledge existed, it just was not data — so promoting it
 * costs no migration, no deploy ordering, and no round trip in a shop with bad
 * signal. Everyone on a version sees the same grouping, so a shared list cannot
 * disagree with itself.
 *
 * WHAT THIS DELIBERATELY CANNOT DO: let a user correct one item. "Queso is
 * dairy, not deli" is a vocabulary edit and a deploy, not a tap. That is the
 * price of having no per-item column, and it is the thing to revisit first if
 * people actually try to fix a grouping (the shape would be a `department`
 * column on `shopping_items`, written at add time and editable).
 *
 * Pure and dependency-free like `payment-links.ts` and `shopping-quantity.ts`,
 * so the matching can be tested exhaustively without a TestBed.
 */

/** A real aisle — the vocabulary's own keys, never a second list. */
export type Department = keyof typeof GROCERY_BY_DEPARTMENT;

/** The bucket for anything the vocabulary does not know. */
export const OTHER_DEPARTMENT = 'other';

/** An aisle, or the catch-all. */
export type ShopGroup = Department | typeof OTHER_DEPARTMENT;

/**
 * The order the groups render in — a walk through a store, not the alphabet.
 * Produce and bakery are by the door, the cold aisles come late so frozen food
 * spends the least time out, and the non-grocery aisles trail.
 *
 * `other` is last by owner decision: the curated aisles should lead even on a
 * list where the catch-all is the biggest group.
 */
export const DEPARTMENT_ORDER: readonly ShopGroup[] = [
  'produce',
  'bakery',
  'deli',
  'meat',
  'dairy',
  'frozen',
  'pantry',
  'snacks',
  'drinks',
  'household',
  'personalCare',
  'tripOutdoor',
  OTHER_DEPARTMENT,
];

/** What each group is called on screen. */
export const DEPARTMENT_LABEL: Readonly<Record<ShopGroup, string>> = {
  produce: 'Produce',
  bakery: 'Bakery',
  deli: 'Deli',
  meat: 'Meat & fish',
  dairy: 'Dairy & eggs',
  frozen: 'Frozen',
  pantry: 'Pantry',
  snacks: 'Snacks',
  drinks: 'Drinks',
  household: 'Household',
  personalCare: 'Personal care',
  tripOutdoor: 'Trip & outdoor',
  other: 'Other',
};

/**
 * Fold an entry down to comparable words: lower case, parentheticals dropped
 * ("toilet paper (big pack)"), anything that is not a letter treated as a gap
 * ("ground beef 80/20"), and each word singularised so "chicken breast" reaches
 * "chicken breasts".
 *
 * Crude on purpose. A real stemmer is a dependency and a bundle cost for a
 * feature whose worst failure is putting a jar in the wrong aisle.
 */
function fold(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((word) =>
      word.endsWith('ies')
        ? `${word.slice(0, -3)}y`
        : word.endsWith('es')
          ? word.slice(0, -2)
          : word.endsWith('s')
            ? word.slice(0, -1)
            : word,
    );
}

/** term (exact, lowercase) -> department. */
const BY_EXACT = new Map<string, Department>();
/** term (folded) -> department. First writer wins, so earlier aisles win a tie. */
const BY_FOLDED = new Map<string, Department>();
/** Folded terms longest-first, for the containment pass. */
const FOLDED_TERMS: { readonly words: readonly string[]; readonly department: Department }[] = [];

for (const [department, terms] of Object.entries(GROCERY_BY_DEPARTMENT) as [
  Department,
  readonly string[],
][]) {
  for (const term of terms) {
    BY_EXACT.set(term, department);
    const words = fold(term);
    const key = words.join(' ');
    if (!BY_FOLDED.has(key)) {
      BY_FOLDED.set(key, department);
    }
    FOLDED_TERMS.push({ words, department });
  }
}
// Longest first, so "chicken broth" beats "chicken" on "chicken broth carton".
FOLDED_TERMS.sort((a, b) => b.words.length - a.words.length || b.words.join(' ').length - a.words.join(' ').length);

/**
 * The department for a typed item name, or `null` when the vocabulary does not
 * know it — which the caller renders as Other.
 *
 * Three passes, cheapest and most certain first: the exact term, the folded
 * term, then the longest known term whose every word appears in the entry (so
 * "2% milk", "a dozen eggs" and "boneless chicken thighs" land). Containment is
 * last because it is the one that can be wrong.
 */
export function departmentOf(name: string): Department | null {
  const trimmed = name.trim().toLowerCase();
  const exact = BY_EXACT.get(trimmed);
  if (exact) {
    return exact;
  }

  const words = fold(name);
  if (words.length === 0) {
    return null;
  }

  const folded = BY_FOLDED.get(words.join(' '));
  if (folded) {
    return folded;
  }

  const present = new Set(words);
  for (const candidate of FOLDED_TERMS) {
    if (candidate.words.every((word) => present.has(word))) {
      return candidate.department;
    }
  }
  return null;
}

/** The group an item renders under — `departmentOf`, with the catch-all named. */
export function shopGroupOf(name: string): ShopGroup {
  return departmentOf(name) ?? OTHER_DEPARTMENT;
}
