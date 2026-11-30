import { defineConfig, globalIgnores } from "eslint/config";
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";

// The full lint is a CI job (Frontend Lint, decided 2026-11-30). The errors
// that predate it are listed in `eslint-suppressions.json` (ESLint's bulk
// suppressions, by file and rule): a new error fails CI, and so does an entry
// whose error is gone. After fixing some, run `npx eslint --prune-suppressions`
// here and commit the smaller file. Never add to it by hand or with
// `--suppress-all`/`--suppress-rule`: the list only shrinks.

/** Where tests and their helpers live (`rules-of-hooks.test.ts` uses the same). */
const TEST_FILES = ["src/**/__tests__/**", "src/**/*.test.{ts,tsx}", "src/test/**"];

const eslintConfig = defineConfig([
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // A hook after an early return changes the hook count between renders and
    // crashes the page (React #310) — the Users page did, on staging, 2026-10-13.
    // `rules-of-hooks.test.ts` also runs this one rule alone, with its own
    // burn-down list.
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
    },
  },
  {
    // A hook called inside a test helper is how `renderHook` is used.
    files: TEST_FILES,
    rules: {
      "react-hooks/rules-of-hooks": "off",
    },
  },
  {
    // The editor is held to WCAG 2.0 A + AA like every Nodaro screen
    // (decided 2026-11-30).
    files: ["src/**/*.{jsx,tsx}"],
    ...jsxA11y.flatConfigs.recommended,
  },
  {
    files: ["src/**/*.{jsx,tsx}"],
    rules: {
      // The recommended options, plus `region`: a scroll box a keyboard must reach to scroll (WCAG 2.1.1, axe's scrollable-region-focusable).
      "jsx-a11y/no-noninteractive-tabindex": ["error", { tags: [], roles: ["tabpanel", "region"], allowExpressionValues: true }],
    },
  },
  {
    rules: {
      // ESLint 10 promoted this to recommended — disable for now, enable incrementally
      "no-useless-assignment": "off",
      // A name starting with `_` is unused on purpose (a parameter a callback
      // must take, `const { marks: _marks, ...rest } = m` leaving a key out of a
      // copy).
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          ignoreRestSiblings: true,
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // Plain scripts served as they are (`public/embed.js`, `public/config.js`),
    // run in the browser.
    files: ["public/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: { window: "readonly", document: "readonly", console: "readonly", URL: "readonly" },
    },
  },
  globalIgnores([
    "dist/**",
    "build/**",
    "node_modules/**",
  ]),
]);

export default eslintConfig;
