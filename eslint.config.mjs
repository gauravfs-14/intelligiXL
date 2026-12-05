import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // The React Compiler plugin flags every setState-in-effect as an
      // error, including legitimate "synchronize with an external system"
      // cases (hydrating from localStorage, resetting on an external
      // open/close trigger). Keep it as guidance, not a build-breaking error.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Local data, model caches and the Kev checkout (scripts/kev.sh).
    ".data/**",
    "src/generated/**",
  ]),
]);

export default eslintConfig;
