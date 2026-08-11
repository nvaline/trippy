#!/usr/bin/env node
// Builds src/app/core/common-passwords.ts. Run with `npm run gen:passwords`.
//
// ## What this list is, and is not (F-139)
//
// It is a **constructed** list of the shapes password spraying actually sends —
// not a ranked top-N from a breach corpus. Nobody should read it as a leak dump.
// HaveIBeenPwned remains the authority on the real corpus, and
// `src/app/core/pwned-password.ts` queries it.
//
// This exists because that HIBP check **fails open**: offline, blocked or slow,
// the password is allowed, because a quality check must not stop people creating
// accounts. That was the right call and it leaves a hole — a network failure
// currently means *no* password check at all. This is the floor beneath it:
// always available, instant, and aware of this particular app.
//
// ## Why generated rather than downloaded
//
// A build that reaches the internet is a build that can fail offline and a
// supply chain that can change under you. The generator is reviewable, the
// output is committed, and `scripts/common-passwords.test.mjs` regenerates and
// compares so the artifact cannot drift from its source.
//
// ## Why the count is not the point
//
// The list is lazily imported, so it costs nothing for the sessions that never
// set a password, which removes size as the binding constraint. What is left is
// quality: this stops where the mechanical patterns stop rather than padding to
// a round number.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'app', 'core', 'common-passwords.ts');

/**
 * 1. THE PERENNIALS.
 *
 * The ones that top every published list, year after year, across every corpus.
 * These are not padding — a spraying run that tries fifty passwords is trying
 * most of these.
 */
const PERENNIALS = [
  'password', 'passw0rd', 'p@ssword', 'p@ssw0rd', 'password1', 'passwords',
  '123456', '12345', '1234', '123456789', '12345678', '1234567', '1234567890', '123123', '112233',
  'qwerty', 'qwertyuiop', 'qwerty123', 'qweasd', 'qazwsx', '1qaz2wsx', '1q2w3e4r', '1q2w3e',
  'asdfgh', 'asdfghjkl', 'zxcvbn', 'zxcvbnm', 'qwertz', 'azerty',
  'letmein', 'welcome', 'admin', 'administrator', 'root', 'guest', 'user', 'test', 'demo',
  'iloveyou', 'princess', 'sunshine', 'monkey', 'dragon', 'shadow', 'master', 'football',
  'baseball', 'basketball', 'soccer', 'hockey', 'superman', 'batman', 'pokemon', 'starwars',
  'freedom', 'whatever', 'trustno1', 'ncc1701', 'jordan', 'michael', 'jennifer', 'thomas',
  'hunter', 'harley', 'ranger', 'buster', 'tigger', 'charlie', 'jessica', 'daniel', 'ashley',
  'bailey', 'chelsea', 'matthew', 'andrew', 'joshua', 'amanda', 'nicole', 'hannah', 'samantha',
  'abc123', 'abcdef', 'abcd1234', 'a1b2c3', 'aaaaaa', 'iloveu', 'lovely', 'flower', 'cookie',
  'summer', 'winter', 'spring', 'autumn', 'january', 'february', 'october', 'december',
  'money', 'secret', 'access', 'login', 'pass', 'temp', 'changeme', 'default', 'system',
  'computer', 'internet', 'samsung', 'google', 'facebook', 'apple', 'android', 'microsoft',
  'chocolate', 'cheese', 'pepper', 'ginger', 'coffee', 'orange', 'purple', 'yellow',
  'liverpool', 'arsenal', 'chelseafc', 'barcelona', 'realmadrid', 'juventus',
  'killer', 'ginger1', 'banana', 'cricket', 'diamond', 'silver', 'golden',
  'qwerty1', 'q1w2e3r4', 'zaq12wsx', 'asdf1234', 'password123', 'admin123', 'welcome123',
];

/**
 * 2. BASES for the suffix expansion below.
 *
 * Ordinary words that people reach for. Kept separate from PERENNIALS because
 * these earn their place through the crossing, not on their own.
 */
const BASES = [
  'password', 'welcome', 'admin', 'login', 'summer', 'winter', 'spring', 'autumn', 'monkey',
  'dragon', 'shadow', 'master', 'sunshine', 'princess', 'football', 'baseball', 'soccer',
  'hockey', 'iloveyou', 'freedom', 'flower', 'cookie', 'chocolate', 'coffee', 'orange',
  'purple', 'yellow', 'silver', 'golden', 'diamond', 'banana', 'cricket', 'letmein',
  'qwerty', 'abc', 'test', 'demo', 'hello', 'happy', 'lucky', 'angel', 'devil', 'ninja',
  'hunter', 'ranger', 'buster', 'charlie', 'jordan', 'michael', 'jessica', 'daniel',
  'matthew', 'andrew', 'joshua', 'amanda', 'nicole', 'hannah', 'samantha', 'ashley',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september',
  'october', 'november', 'december', 'monday', 'friday', 'sunday', 'birthday',
  'family', 'mother', 'father', 'sister', 'brother', 'baby', 'love', 'kisses',
  'music', 'guitar', 'piano', 'dance', 'party', 'beach', 'ocean', 'river', 'mountain',
  'garden', 'house', 'castle', 'rocket', 'planet', 'galaxy', 'star', 'moon', 'sunny',
  'tiger', 'lion', 'eagle', 'shark', 'panda', 'puppy', 'kitty', 'bunny', 'horse',
  'soccer1', 'school', 'college', 'student', 'teacher', 'doctor', 'nurse', 'police',
  'secret', 'private', 'access', 'system', 'network', 'server', 'database', 'backup',
  // 4. TRIPPY-SPECIFIC. The part no downloaded list would ever contain, and the
  // part a user of *this* app is most likely to reach for.
  'trippy', 'itrippy', 'trip', 'trips', 'travel', 'traveler', 'traveller', 'vacation',
  'holiday', 'holidays', 'journey', 'adventure', 'wanderlust', 'explore', 'roadtrip',
  'getaway', 'passport', 'suitcase', 'backpack', 'itinerary', 'destination', 'tahoe',
  'kyoto', 'paris', 'london', 'tokyo', 'newyork', 'hawaii', 'cancun', 'vegas',
];

/**
 * 3. SUFFIXES — the single most productive rule here.
 *
 * `password2024` and `summer2025!` are what spraying actually sends: a word
 * plus the current year, or plus the digits nearest the keyboard. Crossing a few
 * hundred bases with these produces most of this list, and it is the part that
 * maps most directly onto real attacker behaviour.
 */
const SUFFIXES = [
  '', '1', '12', '123', '1234', '12345', '123456', '01', '007', '11', '22', '69', '99', '00',
  '!', '1!', '123!', '@', '#', '$', '.', '?',
  '2020', '2021', '2022', '2023', '2024', '2025', '2026', '2027',
  '2024!', '2025!', '2026!', '2020!',
];

const list = new Set();
const add = (value) => {
  const normalised = String(value).toLowerCase();
  // Anything shorter than the app's own minimum can never be submitted, so
  // carrying it would be dead weight in a payload users download.
  if (normalised.length >= 4) {
    list.add(normalised);
  }
};

for (const perennial of PERENNIALS) add(perennial);
for (const base of BASES) for (const suffix of SUFFIXES) add(base + suffix);

// Digit runs, ascending and descending, at every length people actually use.
const digits = '1234567890';
for (let length = 4; length <= 10; length++) {
  add(digits.slice(0, length));
  add(digits.slice(0, length).split('').reverse().join(''));
  add('9876543210'.slice(0, length));
}

// Repeated single characters — `aaaaaa`, `111111`, `......`.
for (const character of 'abcdefghijklmnopqrstuvwxyz0123456789!.*') {
  for (let length = 4; length <= 10; length++) add(character.repeat(length));
}

// Keyboard walks, in the directions people's fingers actually travel.
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890'];
for (const row of ROWS) {
  for (let length = 4; length <= row.length; length++) {
    add(row.slice(0, length));
    add(row.slice(-length));
    add(row.slice(0, length).split('').reverse().join(''));
  }
}
// Vertical walks — the other thing fingers do.
for (const walk of ['1qaz', '2wsx', '3edc', '4rfv', '5tgb', '6yhn', 'qazwsx', 'wsxedc', 'zaq12wsx']) {
  add(walk);
  for (const suffix of ['', '1', '123', '!', '2025', '2026']) add(walk + suffix);
}

const sorted = [...list].sort();

const banner = `// GENERATED by scripts/generate-common-passwords.mjs — do not edit by hand.
// \`npm run gen:passwords\` rewrites it, and scripts/common-passwords.test.mjs
// fails if this file and the generator disagree.
//
// ${sorted.length} entries. A CONSTRUCTED list of the shapes password spraying
// sends — perennial favourites, keyboard walks, digit runs, base+year, and this
// app's own vocabulary — NOT a ranked top-N from a breach corpus. HaveIBeenPwned
// is the authority on the real corpus; see pwned-password.ts. This list is the
// floor beneath it: it works offline, answers instantly, and knows that
// \`trippy2026\` is an obvious guess here and nowhere else.
//
// Lazily imported, so it costs nothing for the sessions that never set a
// password. That is what lets it be this size at all.
`;

writeFileSync(
  OUT,
  `${banner}\nexport const COMMON_PASSWORDS: ReadonlySet<string> = new Set([\n` +
    sorted.map((entry) => `  ${JSON.stringify(entry)},`).join('\n') +
    '\n]);\n',
  'utf8',
);

console.log(`wrote ${sorted.length} entries to src/app/core/common-passwords.ts`);
