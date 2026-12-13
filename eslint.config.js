import tsParser from "@typescript-eslint/parser";

export default [
  {
    ignores: [
      ".treq/",
      "dist/",
      "dist-ssr/",
      "public/wiki/",
      "src/wiki/.generated/",
      "src-tauri/target/",
      "src-tauri/gen/",
    ],
  },
  {
    files: ["**/*.{ts,tsx,mts,cts}"],
    languageOptions: { parser: tsParser },
  },
  {
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    languageOptions: {
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: {
      "no-constant-binary-expression": "error",
      "no-duplicate-case": "error",
      "no-unsafe-optional-chaining": "error",
      "no-unreachable": "error",
      "no-unsafe-finally": "error",
    },
  },
];
