import * as path from "node:path";

/**
 * Layer 3 — E2E tests (WDIO Obsidian Service).
 * Launches a sandboxed Obsidian, loads this repo as a plugin, and drives real
 * commands/workflows. `plugins: ["."]` loads the built main.js at the repo root.
 */
export const config: WebdriverIO.Config = {
  runner: "local",
  framework: "mocha",
  specs: ["./test/e2e/**/*.e2e.ts"],
  maxInstances: 1,
  capabilities: [
    {
      browserName: "obsidian",
      browserVersion: "latest",
      "wdio:obsidianOptions": {
        installerVersion: "latest",
        plugins: ["."],
        vault: "test/vaults/simple",
      },
    },
  ],
  services: ["obsidian"],
  reporters: ["obsidian"],
  cacheDir: path.resolve(".obsidian-cache"),
  mochaOpts: {
    ui: "bdd",
    timeout: 90_000,
  },
  logLevel: "warn",
};
