import { defineConfig } from "vitest/config";

// Separate from the root vitest.config.ts on purpose: this config's tests drive a
// real browser via Playwright and must not be swept up by the plain `npm test`
// (which only globs test/**/*.test.ts and has no browser installed in CI). Run with:
//   npx vitest run --config test/web/vitest.e2e.config.ts
export default defineConfig({
  test: {
    include: ["test/web/**/*.spec.ts"],
    environment: "node",
    testTimeout: 45_000,
    hookTimeout: 45_000,
  },
});
