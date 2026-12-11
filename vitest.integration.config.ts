import { defineConfig } from "vitest/config";
import "obsidian-integration-testing/vitest/typings";

/**
 * Layer 2 — Integration tests.
 * Run inside a real Obsidian process against a disposable vault.
 * Run serially to avoid several Obsidian instances competing for resources.
 *
 * The harness must be able to launch an Obsidian desktop shell. CI runners do
 * not have Obsidian preinstalled, so pin both the app code (asar) and the
 * Electron installer shell to the latest public release. With these pins the
 * library downloads and caches the shell from Obsidian's GitHub releases
 * (macOS: hdiutil, no GUI interaction) instead of looking for a local install.
 */
export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    fileParallelism: false,
    globalSetup: ["obsidian-integration-testing/vitest-global-setup-plugin"],
    environmentOptions: {
      obsidianTransport: {
        type: "obsidian-cdp",
        obsidianVersion: "public-latest",
        obsidianInstallerVersion: "public-latest",
        isObsidianAppVisible: false,
      },
    },
    testTimeout: 120_000,
    hookTimeout: 180_000,
  },
});
