/**
 * Grocery suggestions for the shopping-item input — a bundled vocabulary, not
 * an API, and that is a decision rather than a shortcut.
 *
 * The API options were researched (2026-08-10) and rejected for now: Open Food
 * Facts allows 10 search requests/min/IP — a group on hotel wifi shares one IP,
 * and one person typing "charcoal" spends most of a minute's budget — and it
 * returns branded products, not grocery words. The keyed providers
 * (Spoonacular et al.) mean a key, a key in the bundle is public, and hiding
 * one means the Edge Function server tier for ~150 free requests a day.
 *
 * A bundled list is instant, works offline in the store aisle, and keystrokes
 * never leave the device — no CSP change, no privacy-page change.
 *
 * THE API SEAM IS THE SIGNATURE. `suggestGroceries(query) → ranked terms` is
 * the contract any future remote source implements (behind a debounce); the
 * suggestion strip in shopping-tab.component does not care where the strings
 * come from. Deliberately not pre-abstracted into an async interface nothing
 * uses yet.
 *
 * Pure and dependency-free, like payment-links.ts, so the ranking can be
 * tested exhaustively without a TestBed.
 */

// Hand-curated and hand-editable, KEYED BY DEPARTMENT. It was a flat array
// with the departments written as section comments; Shop groups by aisle now,
// so that knowledge had to become data. The flat list every ranking uses is
// DERIVED from this, so there is one source of truth rather than a list and a
// map that can drift apart.
//
// The spec guards what a later edit could quietly break: lowercase, trimmed,
// no blanks, and no duplicates within OR across departments.
export const GROCERY_BY_DEPARTMENT = {
  produce: [
    'apples', 'avocados', 'bananas', 'bell peppers', 'berries', 'blueberries',
    'broccoli', 'brussels sprouts', 'cabbage', 'carrots', 'cauliflower',
    'celery', 'cherries', 'cilantro', 'corn', 'cucumbers', 'garlic', 'ginger',
    'grapes', 'green beans', 'green onions', 'jalapenos', 'kale', 'lemons',
    'lettuce', 'limes', 'mangoes', 'melon', 'mixed greens', 'mushrooms',
    'onions', 'oranges', 'parsley', 'peaches', 'pears', 'pineapple',
    'potatoes', 'raspberries', 'spinach', 'strawberries', 'sweet potatoes',
    'tomatoes', 'watermelon', 'zucchini',
  ],
  bakery: [
    'bagels', 'baguette', 'bread', 'buns', 'croissants', 'english muffins',
    'hamburger buns', 'hot dog buns', 'muffins', 'pita', 'rolls',
    'sandwich bread', 'sourdough', 'tortillas', 'wraps',
  ],
  // Added 2026-08-25, from a measured gap: a match-rate check over realistic
  // entries put guacamole, hummus, queso and brie in Other, which is the last
  // place anyone would look for them.
  deli: [
    'hummus', 'guacamole', 'queso', 'deli cheese', 'deli ham', 'deli turkey',
    'potato salad', 'coleslaw', 'rotisserie chicken', 'prepared salad',
    'olive tapenade', 'pimento cheese',
  ],
  meat: [
    'bacon', 'bratwurst', 'chicken breasts', 'chicken thighs', 'chicken wings',
    'ground beef', 'ground turkey', 'hot dogs', 'italian sausage', 'pepperoni',
    'pork chops', 'ribs', 'salami', 'salmon', 'sausage', 'shrimp', 'steak',
    'tilapia', 'tuna',
  ],
  dairy: [
    'butter', 'cheddar cheese', 'cheese slices', 'cottage cheese',
    'cream cheese', 'eggs', 'feta', 'greek yogurt', 'half and half',
    'heavy cream', 'milk', 'mozzarella', 'oat milk', 'almond milk',
    'parmesan', 'shredded cheese', 'sour cream', 'string cheese',
    'whipped cream', 'yogurt', 'brie', 'goat cheese', 'swiss cheese',
    'provolone', 'ricotta',
  ],
  frozen: [
    'frozen berries', 'frozen fries', 'frozen pizza', 'frozen vegetables',
    'frozen waffles', 'ice cream', 'popsicles', 'hash browns', 'waffles',
    'frozen burritos',
  ],
  pantry: [
    'black beans', 'brown rice', 'cereal', 'chicken broth', 'canned corn',
    'canned tomatoes', 'chili', 'crackers', 'flour', 'granola', 'honey',
    'jam', 'jelly', 'ketchup', 'lentils', 'mac and cheese', 'maple syrup',
    'mayo', 'mustard', 'noodles', 'oatmeal', 'olive oil', 'olives',
    'pancake mix', 'pasta', 'pasta sauce', 'peanut butter', 'pickles',
    'pinto beans', 'quinoa', 'ramen', 'ranch dressing', 'rice',
    'salad dressing', 'salsa', 'salt', 'black pepper', 'soy sauce', 'sugar',
    'syrup', 'taco seasoning', 'taco shells', 'tomato sauce', 'tortilla chips',
    'vegetable oil', 'vinegar', 'bbq sauce', 'hot sauce', 'sriracha',
    'cooking spray', 'bouillon', 'breadcrumbs', 'brown sugar', 'cinnamon',
    'cumin', 'oregano', 'paprika', 'vanilla extract', 'baking powder',
    'baking soda', 'chocolate chips', 'bacon bits', 'orange marmalade',
  ],
  snacks: [
    'candy', 'cheese puffs', 'chips', 'chocolate', 'cookies', 'dried fruit',
    'fruit snacks', 'graham crackers', 'granola bars', 'gum', 'gummy bears',
    'jerky', 'marshmallows', 'mixed nuts', 'nuts', 'popcorn', 'potato chips',
    'pretzels', 'protein bars', 'rice cakes', 'trail mix', 'veggie straws',
  ],
  drinks: [
    'apple juice', 'beer', 'club soda', 'coffee', 'coffee creamer', 'cider',
    'energy drinks', 'gatorade', 'ginger ale', 'hot chocolate', 'iced tea',
    'juice boxes', 'kombucha', 'lemonade', 'orange juice', 'red wine',
    'seltzer', 'soda', 'sparkling water', 'sports drinks', 'tea',
    'tonic water', 'water bottles', 'white wine', 'wine',
  ],
  household: [
    'aluminum foil', 'batteries', 'bleach', 'dish soap', 'dishwasher pods',
    'garbage bags', 'hand sanitizer', 'hand soap', 'laundry detergent',
    'napkins', 'paper plates', 'paper towels', 'plastic cups', 'plastic wrap',
    'sandwich bags', 'sponges', 'tissues', 'toilet paper', 'trash bags',
    'ziploc bags', 'air freshener', 'lint roller', 'aluminum pans',
  ],
  personalCare: [
    'aloe vera', 'band aids', 'chapstick', 'conditioner', 'cotton swabs',
    'deodorant', 'face wash', 'floss', 'ibuprofen', 'lotion', 'mouthwash',
    'razors', 'shampoo', 'shaving cream', 'toothbrush', 'toothpaste',
    'tylenol', 'wet wipes',
  ],
  // This is a travel app, so: the aisle no grocery app has.
  tripOutdoor: [
    'beach towels', 'bottled water', 'bug spray', 'bungee cords', 'charcoal',
    'citronella candles', 'cooler', 'firewood', 'first aid kit', 'flashlight',
    'glow sticks', 'ice', 'ice packs', 'insect repellent', 'lighter',
    'lighter fluid', 'matches', 'paper cups', 'propane', 'rope', 'sunscreen',
    'tarp', 'umbrella', 'duct tape', 'phone charger', 'birthday candles',
  ],
} as const satisfies Record<string, readonly string[]>;

/**
 * Every term, flattened. DERIVED, never hand-maintained: a second copy is a
 * second thing to forget to edit.
 */
export const GROCERY_TERMS: readonly string[] = Object.values(GROCERY_BY_DEPARTMENT).flat();

/** A ranked term, plus whether the list already contains it. */
export interface GrocerySuggestion {
  readonly term: string;
  readonly onList: boolean;
}

/**
 * Flags the ranked terms a list already holds — SHOWN, rather than filtered
 * out, because a term silently missing from the strip is indistinguishable
 * from a term the vocabulary does not know. Greyed and unclickable, it answers
 * the question the user was about to ask by tapping it.
 *
 * Kept separate from the ranking so `suggestGroceries` stays the pure
 * `query -> ranked terms` seam a remote source would implement; presence is a
 * local concern no API would know about.
 *
 * Comparison is trimmed and case-folded on the list's side only: GROCERY_TERMS
 * is already lowercase and trimmed, and the spec guards that.
 */
export function markExisting(
  terms: readonly string[],
  existingNames: readonly string[],
): GrocerySuggestion[] {
  const present = new Set(existingNames.map((name) => name.trim().toLowerCase()));
  return terms.map((term) => ({ term, onList: present.has(term) }));
}

/** Ranked matches for a partial item name; [] below the two-character floor. */
export function suggestGroceries(query: string, limit = 6): string[] {
  const needle = query.trim().toLowerCase();
  // One character matches half the vocabulary; that is noise, not help.
  if (needle.length < 2) {
    return [];
  }

  const prefix: string[] = [];
  const wordStart: string[] = [];
  const substring: string[] = [];

  for (const term of GROCERY_TERMS) {
    // An exact match is INCLUDED, and is the strongest match there is.
    //
    // It was excluded at first, on the theory that the Add button already
    // adds the typed text. What that actually produced: typing "bacon" made
    // "+ bacon" vanish while "+ bacon bits" stayed — a suggestion
    // disappearing at the moment the word is completed, and the shorter, more
    // likely item being the one taken away. The pills are the primary way to
    // add now; the Add button is a second target, not a substitute.
    //
    // It needs no special case to rank first: it is a prefix of every other
    // term in the prefix tier, so lexicographic order puts it at the top.
    if (term.startsWith(needle)) {
      prefix.push(term);
    } else if (term.includes(` ${needle}`)) {
      // "bea" should find "green beans": a match at any word boundary reads as
      // intended, where an arbitrary substring ("ea" in "cream") reads as a
      // glitch — which is why substring is the last tier, not the second.
      wordStart.push(term);
    } else if (term.includes(needle)) {
      substring.push(term);
    }
  }

  // Alphabetical within each tier: GROCERY_TERMS arrives grouped by aisle
  // (that grouping is what drives Shop's headers), and aisle order means
  // nothing to a reader of six pills.
  return [...prefix.sort(), ...wordStart.sort(), ...substring.sort()].slice(0, limit);
}
