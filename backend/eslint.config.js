import js from "@eslint/js";

export default [
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "commonjs",
      globals: {
        // Node.js globals
        require: "readonly",
        module: "readonly",
        exports: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        process: "readonly",
        console: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        URL: "readonly",
        URLSearchParams: "readonly",
        DOMException: "readonly",
        fetch: "readonly",
        AbortSignal: "readonly",
        structuredClone: "readonly",
      },
    },
    rules: {
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_|^next$|^req$|^res$" }],
      "no-console": "off", // backend — console is fine
      "no-constant-condition": "warn",
      "no-debugger": "error",
      "no-duplicate-case": "error",
      "no-empty": "warn",
      "no-extra-semi": "warn",
      "no-unreachable": "warn",
      "eqeqeq": ["warn", "always"],
      "no-var": "warn",
      "prefer-const": "warn",
    },
  },
  {
    files: ["eslint.config.js", "vitest*.config.js", "tests/**/*.test.js"],
    languageOptions: {
      sourceType: "module",
    },
  },
  {
    // contracts/website/ is a byte-identical copy of the website repo's contract (hash-checked; linted there).
    // tests/frontend/*.browser.cjs are Playwright scripts with browser globals, run by hand, not by vitest.
    ignores: ["node_modules/", "*.bak", "*.bak.*", "contracts/website/", "tests/frontend/*.browser.cjs"],
  },
];
