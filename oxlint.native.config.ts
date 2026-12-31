import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";

/**
 * Native Rust Oxlint configuration without JS plugins.
 *
 * Used by `scripts/lint.mjs` for explicit pure-TS targets that do not reference
 * `react-native` or `StyleSheet`, skipping the JS plugin bridge (~559 ms -> ~68 ms).
 * Keep shared rules and overrides in sync with `oxlint.config.ts`.
 */
export default defineConfig({
  extends: [core, react],
  ignorePatterns: [".agents/**", "benchmark/**"],
  overrides: [
    {
      files: ["**/*.test.ts", "**/*.test.tsx", "**/__tests__/**"],
      rules: {
        "react/globals": "off",
        "react/jsx-no-useless-fragment": "off",
      },
    },
  ],
  rules: {
    "node/callback-return": "off",
    "react/immutability": "off",
    "react/memo-dependencies": "off",
    "react/purity": "off",
    "react/refs": "off",
  },
});
