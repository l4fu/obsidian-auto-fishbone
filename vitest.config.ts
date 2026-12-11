import { defineConfig } from "vitest/config";

/**
 * Layer 1 — Unit tests.
 * Pure functions and logic that do not need a real Obsidian runtime.
 * `obsidian-test-mocks/vitest-setup` patches globals/prototypes and aliases
 * the `obsidian` module to in-memory mocks automatically.
 */
export default defineConfig({
  // `obsidian` is a types-only package (no JS entry), so Vite cannot resolve it
  // during transform. Alias it to the in-memory mock; vitest-setup patches globals.
  resolve: {
    alias: [{ find: /^obsidian$/, replacement: "obsidian-test-mocks/obsidian" }],
  },
  test: {
    // Use injected globals: importing `vitest` from a transformed test module
    // resolves to a second runner instance under Vitest 4 / Node 22 and leaves
    // `describe()` without runner state.
    globals: true,
    include: ["test/unit/**/*.test.ts"],
    environment: "jsdom",
    setupFiles: ["obsidian-test-mocks/vitest-setup"],
    testTimeout: 15_000,
    coverage: {
      provider: "v8",
      include: ["src/core/**/*.ts", "src/render/**/*.ts", "src/storage/**/*.ts", "src/model/**/*.ts"],
      exclude: ["src/main.ts", "src/ui/**/*.ts"],
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage",
    },
  },
});
