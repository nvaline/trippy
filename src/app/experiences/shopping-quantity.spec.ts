import {
  SHOPPING_UNITS,
  SHOPPING_UNIT_GROUPS,
  formatQuantity,
  parseQuantity,
} from './shopping-quantity';

/**
 * The four shapes a quantity can take, and the vocabulary's own invariants.
 *
 * The data guard matters as much as the formatting: SHOPPING_UNITS is
 * hand-edited and must stay in step with the `shopping_items_unit_known`
 * check constraint, which is the actual enforcement. A term added here and
 * not there is refused by the database at Save time — the guard cannot see
 * across that boundary, so it pins what it can.
 */
describe('formatQuantity', () => {
  it('renders nothing when there is no quantity', () => {
    // The template renders the badge or the "add one" affordance off this
    // single answer, rather than re-deciding what "no quantity" means.
    expect(formatQuantity(null, null)).toBeNull();
    expect(formatQuantity(null, 'lb')).toBeNull();
  });

  it('renders a bare count with a multiplication sign', () => {
    // "12 eggs" reads as part of the name; "12× eggs" reads as a count.
    expect(formatQuantity(12, null)).toBe('12×');
  });

  it('renders a measured quantity', () => {
    expect(formatQuantity(2.5, 'lb')).toBe('2.5 lb');
    expect(formatQuantity(500, 'g')).toBe('500 g');
  });

  it('pluralises packaging words but not abbreviations', () => {
    expect(formatQuantity(3, 'bag')).toBe('3 bags');
    expect(formatQuantity(2, 'box')).toBe('2 boxes');
    expect(formatQuantity(2, 'bunch')).toBe('2 bunches');
    // "2 lbs" is common but wrong, and "2 gs" is nonsense.
    expect(formatQuantity(2, 'lb')).toBe('2 lb');
    expect(formatQuantity(2, 'g')).toBe('2 g');
    // Invariant even though it is a packaging word — "2 dozens" is wrong,
    // which is why plurals are a table rather than a rule about the group.
    expect(formatQuantity(2, 'dozen')).toBe('2 dozen');
  });

  it('keeps the singular at exactly one', () => {
    expect(formatQuantity(1, 'bag')).toBe('1 bag');
    expect(formatQuantity(1, 'bunch')).toBe('1 bunch');
  });

  it('trims the trailing zeros the column adds', () => {
    // numeric(8,2) hands back 2.00 for a plain 2; "2.00 lb chicken" is noise.
    expect(formatQuantity(2.0, 'lb')).toBe('2 lb');
    expect(formatQuantity(2.5, 'lb')).toBe('2.5 lb');
    expect(formatQuantity(0.5, 'kg')).toBe('0.5 kg');
  });

  it('shows an unknown unit verbatim rather than dropping it', () => {
    // A newer migration meeting an older bundle. Degrade, never discard: the
    // same contract db-enums.ts keeps for every other narrowed column.
    expect(formatQuantity(2, 'furlong')).toBe('2 furlong');
  });

  it('refuses to render a quantity the database would not store', () => {
    expect(formatQuantity(0, 'lb')).toBeNull();
    expect(formatQuantity(-1, 'lb')).toBeNull();
    expect(formatQuantity(Number.NaN, 'lb')).toBeNull();
  });
});

describe('parseQuantity', () => {
  it('reads a plain number', () => {
    expect(parseQuantity('2')).toBe(2);
    expect(parseQuantity('  2.5  ')).toBe(2.5);
  });

  it('treats an empty field as no quantity', () => {
    // Which is also what Clear sends, so the two paths agree by construction.
    expect(parseQuantity('')).toBeNull();
    expect(parseQuantity('   ')).toBeNull();
  });

  it('refuses what the check constraint would refuse', () => {
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('-1')).toBeNull();
    expect(parseQuantity('10000')).toBeNull();
  });

  it('refuses text, rather than letting Number() guess', () => {
    expect(parseQuantity('abc')).toBeNull();
    expect(parseQuantity('2abc')).toBeNull();
    // Number('') is 0 and Number(' 2 ') is 2 — the blank check has to run
    // first, and this pins that it does.
    expect(parseQuantity('Infinity')).toBeNull();
  });

  it('rounds to the two decimals the column stores', () => {
    // Otherwise the client sends a value the database silently rounds
    // underneath it, and the row reads back as something nobody typed.
    expect(parseQuantity('2.555')).toBe(2.56);
  });
});

describe('SHOPPING_UNITS invariants', () => {
  it('has unique, lowercase, non-blank values', () => {
    for (const unit of SHOPPING_UNITS) {
      expect(unit.value).withContext(unit.value).toBe(unit.value.toLowerCase().trim());
      expect(unit.value.length).toBeGreaterThan(0);
      expect(unit.plural.length).withContext(unit.value).toBeGreaterThan(0);
    }
    expect(new Set(SHOPPING_UNITS.map((unit) => unit.value)).size).toBe(SHOPPING_UNITS.length);
  });

  it('groups every unit exactly once, in render order', () => {
    // A unit missing from the groups is a unit the select cannot offer, which
    // no formatting spec would catch.
    const grouped = SHOPPING_UNIT_GROUPS.flatMap((entry) => entry.units);
    expect(grouped.length).toBe(SHOPPING_UNITS.length);
    expect(SHOPPING_UNIT_GROUPS.map((entry) => entry.group)).toEqual(['Weight', 'Volume', 'Packaging']);
  });

  it('is the vocabulary the check constraint declares', () => {
    // Mirrors shopping_items_unit_known. The database is the enforcement; this
    // pins the client's copy so a one-sided edit fails here rather than at a
    // user's Save button.
    expect(SHOPPING_UNITS.map((unit) => unit.value)).toEqual([
      'lb', 'oz', 'kg', 'g',
      'gal', 'qt', 'l', 'ml',
      'pack', 'box', 'bag', 'can', 'bottle', 'bunch', 'dozen',
    ]);
  });
});
