// @ts-check
const eslint = require("@eslint/js");
const { defineConfig } = require("eslint/config");
const tseslint = require("typescript-eslint");
const angular = require("angular-eslint");

module.exports = defineConfig([
  {
    files: ["**/*.ts"],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.recommended,
      tseslint.configs.stylistic,
      angular.configs.tsRecommended,
    ],
    processor: angular.processInlineTemplates,
    rules: {
      "@angular-eslint/directive-selector": [
        "error",
        {
          type: "attribute",
          prefix: "app",
          style: "camelCase",
        },
      ],
      "@angular-eslint/component-selector": [
        "error",
        {
          type: "element",
          prefix: "app",
          style: "kebab-case",
        },
      ],
    },
  },
  {
    files: ["**/*.html"],
    extends: [
      angular.configs.templateRecommended,
      angular.configs.templateAccessibility,
    ],
    rules: {
      // Warnings, not errors — deliberately, and not permanently.
      //
      // These two fire 14 times, every one of them on a modal backdrop
      // (`<div (click)="close()">`) across the five dialogs in
      // experience-detail, chat-tab and itinerary-tab. That is audit finding
      // L1: the modals have no dialog semantics, focus trap, focus restore or
      // Esc-to-close either.
      //
      // Satisfying the rule alone is easy and dishonest — a tabindex and a
      // keydown binding would silence it without a keyboard user being any
      // better off. The real fix is L1's, and until it happens these stay
      // visible on every lint run rather than being disabled and forgotten.
      "@angular-eslint/template/click-events-have-key-events": "warn",
      "@angular-eslint/template/interactive-supports-focus": "warn",
    },
  }
]);
