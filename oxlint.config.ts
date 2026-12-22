import { defineConfig } from "oxlint"
import {
  dependencyBoundaryMessage,
  foundationSourceGlobs,
  outwardPackageNames,
} from "./scripts/dependency-layers.mjs"

export default defineConfig({
  ignorePatterns: ["**/dist/**", "crates/naos-core/tests/fixtures/**"],
  overrides: [
    {
      files: foundationSourceGlobs,
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: outwardPackageNames.map((name) => ({
              message: dependencyBoundaryMessage,
              name,
            })),
            patterns: outwardPackageNames.map((name) => ({
              group: [`${name}/*`],
              message: dependencyBoundaryMessage,
            })),
          },
        ],
      },
    },
    {
      files: ["scripts/verify-fresh-project.mjs"],
      rules: {
        "no-useless-escape": "off",
      },
    },
    {
      files: ["**/*.test.{ts,tsx,js,mjs}", "**/*.spec.{ts,tsx,js,mjs}"],
      plugins: ["vitest"],
      rules: {
        // Existing test suites intentionally use Vitest's 2-arg expect(value, message),
        // untyped vi.fn() spies, helper-based assertions, and guarded expects.
        "vitest/expect-expect": "off",
        "vitest/no-conditional-expect": "off",
        "vitest/no-focused-tests": "error",
        "vitest/no-standalone-expect": "off",
        "vitest/require-mock-type-parameters": "off",
        "vitest/require-to-throw-message": "off",
        "vitest/valid-expect": "off",
      },
    },
    {
      // Unit tests should not ship skipped cases; Playwright specs may still use
      // runtime-conditional `test.skip(({ browserName }) => ...)` guards.
      files: ["**/*.test.{ts,tsx,js,mjs}"],
      plugins: ["vitest"],
      rules: {
        "vitest/no-disabled-tests": "error",
      },
    },
  ],
})
