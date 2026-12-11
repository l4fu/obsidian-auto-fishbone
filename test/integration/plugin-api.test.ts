import { describe, expect, it } from "vitest";
import { evalInObsidian } from "obsidian-integration-testing";
import { getTemporaryVault } from "obsidian-integration-testing/vitest-global-setup-plugin";

/**
 * Layer 2 — code executed inside a real Obsidian process.
 * Each `callback` is serialised and must be self-contained: no closures over
 * imports or outer variables except values passed through `input`.
 */
describe("Auto-Fishbone plugin in Obsidian", () => {
  const vault = getTemporaryVault();

  it("is enabled in the temporary vault", async () => {
    const enabled = await evalInObsidian({
      input: { pluginId: "ob-fishbone" },
      callback: ({ app, pluginId }) =>
        (app as never as { plugins: { enabledPlugins: Set<string> } }).plugins.enabledPlugins.has(
          pluginId,
        ),
      vaultPath: vault.path,
    });
    expect(enabled).toBe(true);
  });

  it("registers the new-fishbone command", async () => {
    const registered = await evalInObsidian({
      callback: ({ app }) => {
        const commands = (app as never as { commands: { commands: Record<string, unknown> } })
          .commands.commands;
        return Object.keys(commands).some((id) => id.includes("new-fishbone"));
      },
      vaultPath: vault.path,
    });
    expect(registered).toBe(true);
  });

  it("creates and reads a note through the real Vault API", async () => {
    const path = await evalInObsidian({
      input: { noteName: "Integration Note" },
      callback: async ({ app, noteName }) => {
        const file = await app.vault.create(`${noteName}.md`, "# Hello from integration test");
        return file.path;
      },
      vaultPath: vault.path,
    });
    expect(path).toBe("Integration Note.md");

    const content = await evalInObsidian({
      input: { target: path },
      callback: ({ app, target }) => app.vault.adapter.read(target),
      vaultPath: vault.path,
    });
    expect(content).toContain("Hello from integration test");
  });
});
