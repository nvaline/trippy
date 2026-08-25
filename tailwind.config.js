/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{html,ts}'],
  theme: {
    extend: {
      spacing: {
        // Tailwind v4 generates any multiple of 0.25rem on demand; v3 (what this
        // project is on) ships a fixed scale that stops its half-steps at 3.5.
        // The design handoffs were written against v4, so `px-4.5` / `w-4.5`
        // reached the templates and emitted NOTHING — a class that does not
        // exist is silently no padding, not an error. That shipped as the
        // shopping list cards' text sitting flush against their border, and as
        // seven unsized icons in chat and the timeline.
        //
        // 1.125rem = 18px, which is what v4's 4.5 means. Declaring it here fixes
        // every site at once and keeps the handoffs' spacing honest.
        // `scripts/tailwind-scale.test.mjs` fails on the next value that is used
        // but not declared.
        4.5: '1.125rem',
      },
    },
  },
  plugins: [],
}
