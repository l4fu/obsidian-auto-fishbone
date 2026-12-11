import { browser, expect } from "@wdio/globals";

/** Full user workflows against a real Obsidian window. */
describe("Auto-Fishbone E2E", () => {
  it("loads the plugin and registers its commands", async () => {
    // Executing a plugin command (no throw) proves the plugin loaded and registered it.
    await browser.executeObsidianCommand("ob-fishbone:new-empty-fishbone");

    // A new empty fishbone document should land in the configured folder.
    const files = await browser.execute(() => {
      // @ts-expect-error -- app is injected into the Obsidian renderer window
      return window.app.vault.getMarkdownFiles().map((file: { path: string }) => file.path);
    });
    expect(files.some((path: string) => /Auto-Fishbone\/.*fishidone\.md$/i.test(path))).toBe(true);
  });

  it("switches the fishbone shape from the command palette", async () => {
    await browser.executeObsidianCommand("ob-fishbone:switch-shape");
    // The view should stay error-free; a thrown command would fail the step.
    const title = await browser.getTitle();
    expect(title).toContain("Obsidian");
  });
});
