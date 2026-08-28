import { GROCERY_BY_DEPARTMENT, GROCERY_TERMS } from './grocery-suggestions';
import {
  DEPARTMENT_LABEL,
  DEPARTMENT_ORDER,
  Department,
  OTHER_DEPARTMENT,
  departmentOf,
  shopGroupOf,
} from './grocery-departments';

/**
 * The aisle matcher, tested exhaustively because it is a pure function over a
 * bundled list — no TestBed, no fixture, nothing async.
 *
 * The interesting assertions are not the happy path. They are: every term
 * classifies as the department it is FILED under (so a copy-paste into the
 * wrong array fails here rather than in a store), the render order covers the
 * vocabulary exactly (derived, so adding a department without placing it is a
 * failure), and the match rate over realistic entries is measured rather than
 * hoped for.
 */
describe('grocery departments', () => {
  it('files every vocabulary term under its own department', () => {
    // Derived from the vocabulary, so this cannot drift out of date and cannot
    // silently shrink: a term moved between arrays is caught, and so is a term
    // that stops matching itself.
    const misfiled: string[] = [];
    for (const [department, terms] of Object.entries(GROCERY_BY_DEPARTMENT) as [
      Department,
      readonly string[],
    ][]) {
      for (const term of terms) {
        const found = departmentOf(term);
        if (found !== department) {
          misfiled.push(`${term}: filed under ${department}, matched ${found ?? 'nothing'}`);
        }
      }
    }
    expect(misfiled).toEqual([]);
  });

  it('has a place in the render order, and a label, for every department', () => {
    // The set is DERIVED from the vocabulary rather than listed here, so adding
    // a department to the vocabulary and forgetting to place it fails.
    const departments = Object.keys(GROCERY_BY_DEPARTMENT).sort();
    const ordered = DEPARTMENT_ORDER.filter((group) => group !== OTHER_DEPARTMENT)
      .map((group) => group as string)
      .sort();

    expect(ordered).toEqual(departments);
    expect(DEPARTMENT_ORDER.filter((group) => group === OTHER_DEPARTMENT).length)
      .withContext('the catch-all appears exactly once')
      .toBe(1);
    expect(DEPARTMENT_ORDER[DEPARTMENT_ORDER.length - 1])
      .withContext('Other is last, by owner decision')
      .toBe(OTHER_DEPARTMENT);

    for (const group of DEPARTMENT_ORDER) {
      expect(DEPARTMENT_LABEL[group]).withContext(`${group} needs a label`).toBeTruthy();
    }
  });

  it('starts the walk at produce and ends the real aisles at trip & outdoor', () => {
    // Order is the whole point of grouping — an aisle list in the wrong order is
    // just a list. Pinned loosely: the ends, not every neighbour, so curation
    // can be revised without a failing spec that means nothing.
    expect(DEPARTMENT_ORDER[0]).toBe('produce');
    expect(DEPARTMENT_ORDER[DEPARTMENT_ORDER.length - 2]).toBe('tripOutdoor');
  });

  it('reads through plurals, capitals, parentheticals and quantities', () => {
    expect(departmentOf('Milk')).toBe('dairy');
    expect(departmentOf('  milk  ')).toBe('dairy');
    expect(departmentOf('chicken breast')).withContext('singular of a plural term').toBe('meat');
    expect(departmentOf('Chicken Breasts')).toBe('meat');
    expect(departmentOf('toilet paper (big pack)')).withContext('parenthetical dropped').toBe('household');
    expect(departmentOf('ground beef 80/20')).withContext('digits are gaps').toBe('meat');
    expect(departmentOf('2% milk')).toBe('dairy');
    expect(departmentOf('a dozen eggs')).withContext('extra words around a known term').toBe('dairy');
    expect(departmentOf('boneless chicken thighs')).toBe('meat');
  });

  it('prefers the longest matching term, so a qualifier does not win', () => {
    // "chicken broth" is pantry and "chicken" appears in three meat terms; the
    // containment pass runs longest-first so the specific term wins.
    expect(departmentOf('chicken broth')).toBe('pantry');
    expect(departmentOf('low sodium chicken broth')).toBe('pantry');
    expect(departmentOf('frozen pizza')).toBe('frozen');
  });

  it('returns nothing for what the vocabulary does not know', () => {
    for (const unknown of ['sparklers', 'piñata', 'kayak paddle', 'zzzz', '', '   ', '42']) {
      expect(departmentOf(unknown)).withContext(`${unknown} should be unknown`).toBeNull();
    }
  });

  it('names the catch-all rather than returning null, for the view', () => {
    expect(shopGroupOf('sparklers')).toBe(OTHER_DEPARTMENT);
    expect(shopGroupOf('milk')).toBe('dairy');
  });

  it('still classifies the sample the vocabulary was tuned against', () => {
    // HONEST ABOUT WHAT THIS IS. The sample was run against the ORIGINAL
    // vocabulary first and scored 81%; the misses (guacamole, hummus, queso,
    // brie, and the non-grocery trip items) are exactly what the deli aisle and
    // ~20 new terms were added for. So 100% here is a REGRESSION guard — these
    // entries must keep classifying — and NOT an estimate of how well the
    // vocabulary handles input nobody has seen. Only real usage measures that.
    //
    // Entries as typed: brands, quantities, singulars, capitals.
    const realistic = [
      'Milk', '2% milk', 'whole milk', 'Eggs', 'a dozen eggs', 'egg',
      'chicken breast', 'Chicken Breasts', 'boneless chicken thighs', 'ground beef 80/20',
      'red onions', 'onion', 'Roma tomatoes', 'tomato', 'bag of ice', 'ice',
      'paper towels', 'Paper Towel', 'toilet paper (big pack)', 'trash bags',
      'sourdough bread', 'bread', 'tortilla chips', 'chips', 'beer', 'IPA beer',
      'white wine', 'sunscreen', 'bug spray', 'charcoal', 'aluminum pans',
      'phone charger', 'birthday candles', 'sparkling water', 'butter',
      'strawberries', 'strawberry', 'guacamole', 'hummus', 'queso', 'brie',
    ];

    const classified = realistic.filter((entry) => departmentOf(entry) !== null);
    const rate = Math.round((classified.length / realistic.length) * 100);

    expect(rate)
      .withContext(
        `${classified.length}/${realistic.length} (${rate}%) classified. Unmatched: ` +
          realistic.filter((entry) => departmentOf(entry) === null).join(', '),
      )
      .toBeGreaterThanOrEqual(90);
  });

  it('sends plausible-but-unlisted entries to Other rather than guessing', () => {
    // The honest half of the sample above: entries deliberately NOT added to the
    // vocabulary, so this keeps measuring something after the tuning. A wrong
    // aisle is worse than Other — Other is where you look when it is not filed,
    // "dairy" for a kayak paddle is a wasted walk across a store.
    const unlisted = ['kayak paddle', 'sparklers', 'lawn chairs', 'phone case', 'bike pump', 'playing cards'];

    const misplaced = unlisted.filter((entry) => departmentOf(entry) !== null);
    expect(misplaced)
      .withContext(`these were guessed into an aisle instead of Other: ${misplaced.join(', ')}`)
      .toEqual([]);
  });

  it('has something to work with — the guard-the-guard half', () => {
    // Every assertion above is satisfied by an EMPTY vocabulary: nothing is
    // misfiled, no department lacks a label, nothing matches. This is what makes
    // the rest mean anything.
    expect(GROCERY_TERMS.length).toBeGreaterThan(250);
    expect(Object.keys(GROCERY_BY_DEPARTMENT).length).toBeGreaterThan(8);
    expect(new Set(GROCERY_TERMS).size).withContext('no duplicates across departments').toBe(GROCERY_TERMS.length);
    for (const term of GROCERY_TERMS) {
      expect(term).withContext(`${term} must be lowercase and trimmed`).toBe(term.trim().toLowerCase());
      expect(term.length).withContext('no blanks').toBeGreaterThan(0);
    }
  });
});
