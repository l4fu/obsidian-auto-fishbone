import { defineConfig } from "vitest/config";

/**
 * Layer 2 — Integration tests.
 * Run inside a real Obsidian process against a disposable vault.
 * Run serially to avoid several Obsidian instances competing for resources.
 */
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    fileParallelism: false,
    globalSetup: ["obsidian-integration-testing/vitest-global-setup-plugin"],
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
