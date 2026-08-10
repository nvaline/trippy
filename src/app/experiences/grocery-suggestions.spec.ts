import { GROCERY_TERMS, markExisting, suggestGroceries } from './grocery-suggestions';

/**
 * The suggestion ranking, and the vocabulary's own invariants.
 *
 * The data guard matters as much as the ranking specs: GROCERY_TERMS is a
 * hand-curated list that will be hand-edited again, and the matcher assumes
 * lowercase, trimmed, unique entries — assumptions an added "Paper Towels "
 * would quietly break for exactly one term.
 */
describe('suggestGroceries', () => {
  it('ranks prefix over word-start over substring', () => {
    // "be" prefixes beer/bell peppers/berries…, word-starts "green beans" and
    // "gummy bears", and merely occurs inside "bratwurst"… no — inside terms
    // like "bratwurst" it does not occur; "be" occurs in "bell..." already
    // counted. Use a needle where all three tiers populate:
    const results = suggestGroceries('bean', 10);

    // prefix: none ("beans" alone is not a term). word-start: black beans,
    // green beans, pinto beans. substring: none.
    expect(results).toEqual(['black beans', 'green beans', 'pinto beans']);
  });

  it('puts a true prefix first even when word-starts exist', () => {
    const results = suggestGroceries('ba', 10);

    // Nine prefix matches (alphabetical), then the word-start tier begins —
    // "garbage bags" via " ba". The first draft of this expectation listed
    // "bbq sauce" as a prefix of "ba", which it is not; the matcher was right
    // and the hand-written list was wrong.
    expect(results).toEqual([
      'bacon', 'bacon bits', 'bagels', 'baguette', 'baking powder',
      'baking soda', 'bananas', 'band aids', 'batteries',
      'garbage bags',
    ]);
  });

  it('finds a word in the middle of a term', () => {
    expect(suggestGroceries('towel')).toEqual(['beach towels', 'paper towels']);
  });

  it('folds case and whitespace', () => {
    expect(suggestGroceries('  MiL  ')).toEqual(suggestGroceries('mil'));
    expect(suggestGroceries('mil')).toContain('milk');
  });

  it('stays quiet below two characters', () => {
    // One keystroke matches half the vocabulary; that is noise, not help.
    expect(suggestGroceries('m')).toEqual([]);
    expect(suggestGroceries(' ')).toEqual([]);
    expect(suggestGroceries('')).toEqual([]);
  });

  it('caps at the limit', () => {
    expect(suggestGroceries('ch', 3).length).toBe(3);
    expect(suggestGroceries('ch').length).toBe(6);
  });

  it('leads with the exact match, rather than dropping it', () => {
    // The reported bug: "bacon" returned only "bacon bits", because the exact
    // match was excluded on the theory that the Add button covers it. What a
    // user saw was a suggestion vanishing as they finished typing the word.
    expect(suggestGroceries('bacon')).toEqual(['bacon', 'bacon bits']);
  });

  it('puts the exact match first even against many longer siblings', () => {
    // No special case does this: the exact match is a prefix of every other
    // term in the prefix tier, so alphabetical order lifts it to the top.
    expect(suggestGroceries('ice')[0]).toBe('ice');
    expect(suggestGroceries('milk')[0]).toBe('milk');
  });

  it('still offers the longer relatives alongside it', () => {
    expect(suggestGroceries('milk')).toContain('oat milk');
  });

  it('returns nothing for a term the vocabulary does not know', () => {
    expect(suggestGroceries('xylophone')).toEqual([]);
  });
});

describe('markExisting', () => {
  it('flags a term the list already holds, and keeps it in place', () => {
    // Shown, not filtered: a term missing from the strip is indistinguishable
    // from a term the vocabulary does not know.
    expect(markExisting(['bacon', 'bacon bits'], ['bacon'])).toEqual([
      { term: 'bacon', onList: true },
      { term: 'bacon bits', onList: false },
    ]);
  });

  it('folds case and whitespace on the list side', () => {
    // Items are free text, so "  Bacon " is a name a user really can create.
    expect(markExisting(['bacon'], ['  Bacon '])).toEqual([{ term: 'bacon', onList: true }]);
  });

  it('matches whole names only', () => {
    // "bacon bits" on the list does not make plain "bacon" unavailable.
    expect(markExisting(['bacon'], ['bacon bits'])).toEqual([{ term: 'bacon', onList: false }]);
  });

  it('flags nothing against an empty list', () => {
    expect(markExisting(['milk', 'ice'], [])).toEqual([
      { term: 'milk', onList: false },
      { term: 'ice', onList: false },
    ]);
  });
});

describe('GROCERY_TERMS invariants', () => {
  it('is lowercase and trimmed, which the matcher assumes', () => {
    for (const term of GROCERY_TERMS) {
      expect(term).withContext(term).toBe(term.toLowerCase().trim());
    }
  });

  it('has no blanks and no duplicates', () => {
    expect(GROCERY_TERMS.every((term) => term.length > 0)).toBeTrue();
    expect(new Set(GROCERY_TERMS).size).toBe(GROCERY_TERMS.length);
  });

  it('is big enough to be useful and small enough to bundle', () => {
    // Not a magic number — a tripwire for both failure directions: someone
    // pruning it to twenty terms, or someone pasting a 50k-word corpus into
    // the initial bundle.
    expect(GROCERY_TERMS.length).toBeGreaterThan(250);
    expect(GROCERY_TERMS.length).toBeLessThan(1000);
  });
});
