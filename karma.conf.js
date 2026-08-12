// Karma configuration — exists for exactly one reason: to make a flaky run
// reproducible (F-269).
//
// ## Why this file exists
//
// Jasmine runs the suite in a RANDOM order, and Angular's builder does not
// configure it, so Jasmine's defaults applied. Measured from inside a spec on
// this repo, before this file existed:
//
//     random: true
//     seed: null
//     defaultTimeoutInterval: 5000
//
// Random ordering is a good default — it is how a spec that depends on the
// leftovers of whichever spec ran before it gets caught. But an UNREPORTED seed
// makes every failure a one-off: when CI goes red on an ordering interaction,
// the order that produced it is gone the moment the run ends, and the next run
// asks a different question.
//
// That is the state F-269 sat in through two sessions. Its avatar spec failed
// once, inside the full suite, on a change touching neither avatars nor uploads,
// and seven candidate mechanisms were later eliminated by direct measurement —
// fixture determinism, fixture degradation under graphics pressure, heap
// pressure, the 5s Jasmine ceiling (the work takes 44.8ms of it), the
// AuthService boot race, global monkeypatching, and clock leakage. All clean.
// The one thing never available was the order it ran in.
//
// So the seed is chosen here, printed on every run, and overridable by env var.
// A red run now ends with a command that reproduces it.
//
// ## The trap this file walked into, recorded so nobody re-walks it
//
// `@angular/build:karma` does NOT merge a user config into its generated one.
// Read from the builder source rather than assumed:
//
//     const karmaOptions = options.karmaConfig ? {} : getBuiltInKarmaConfig(...)
//
// Supplying `karmaConfig` at all replaces the built-in config with `{}`. A
// minimal file containing nothing but `config.set({})` therefore produces
// `Uncaught ReferenceError: describe is not defined` — the jasmine framework is
// simply never loaded. Everything below the seed is a faithful copy of
// `getBuiltInKarmaConfig`, and it has to stay in step with it: on an Angular
// upgrade, re-read that function and diff it against this file.

const seedFromEnv = process.env.JASMINE_SEED;
const seed = seedFromEnv && seedFromEnv.trim() ? seedFromEnv.trim() : String(Math.floor(Math.random() * 100000));

// Printed straight to stdout rather than through a Karma reporter, so it
// survives the case that matters: a run that dies before any reporter has
// produced output, which is what a crashed or hung browser looks like.
console.log(
  `\nJasmine spec order seed: ${seed}\n` +
    `  Replay this exact order with:  JASMINE_SEED=${seed} npm run test:ci\n`,
);

module.exports = function (config) {
  config.set({
    basePath: '',
    frameworks: ['jasmine'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      require('karma-jasmine-html-reporter'),
      require('karma-coverage'),
    ],
    client: {
      jasmine: {
        // Kept ON deliberately. The point of this file is not to stop the suite
        // reordering — order-dependence is a real defect class and randomising
        // is how it gets caught. The point is that when it catches one, the
        // order is recoverable instead of lost.
        random: true,
        seed,
      },
    },
    jasmineHtmlReporter: {
      suppressAll: true, // removes the duplicated traces
    },
    coverageReporter: {
      dir: require('node:path').join(__dirname, 'coverage', 'trippy'),
      subdir: '.',
      reporters: [{ type: 'html' }, { type: 'text-summary' }],
    },
    reporters: ['progress', 'kjhtml'],
    browsers: ['Chrome'],
    customLaunchers: {
      ChromeHeadlessNoSandbox: {
        base: 'ChromeHeadless',
        flags: ['--no-sandbox', '--headless', '--disable-gpu', '--disable-dev-shm-usage'],
      },
    },
    restartOnFileChange: true,
  });
};
