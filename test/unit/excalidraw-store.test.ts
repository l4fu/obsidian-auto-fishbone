import { ExcalidrawStore } from "../../src/storage/ExcalidrawStore";
import { validateScene } from "../../src/storage/ExcalidrawElements";
import { matchesAutoOpenSuffix } from "../../src/model/types";
import { makeData } from "../fixtures/data";

function makeStore() {
  return new ExcalidrawStore({} as never, () => ({
    folder: "Auto-Fishbone",
    fileNameTemplate: "fishidone",
  }));
}

describe("ExcalidrawStore", () => {
  const store = makeStore();
  const data = makeData();

  it("serializes Excalidraw-compatible markdown", () => {
    const markdown = store.serialize(data);
    expect(markdown).toContain("excalidraw-plugin: parsed");
    expect(markdown).toMatch(/^excalidraw-open-md: true$/m);
    expect(markdown).toContain("## Drawing");
  });

  it("round-trips the fishbone structure through markdown", () => {
    const parsed = store.parse(store.serialize(data));
    expect(parsed?.data.meta.topic).toBe(data.meta.topic);
    expect(parsed?.data.bones).toHaveLength(data.bones.length);
  });

  it("produces a scene with shapes, text and connections", () => {
    const scene = store.parseScene(store.serialize(data));
    expect(scene).not.toBeNull();
    expect(validateScene(scene!)).toEqual([]);
    expect(scene!.elements.some((el) => el.type === "rectangle")).toBe(true);
    expect(scene!.elements.some((el) => el.type === "text")).toBe(true);
    expect(scene!.elements.some((el) => el.type === "line" || el.type === "arrow")).toBe(true);
  });

  it("recovers the structure from customData when the META comment is stripped", () => {
    const markdown = store.serialize(data).replace(/<!-- AUTO-FISHBONE:META[\s\S]*?-->/, "");
    expect(store.parse(markdown)?.data.bones).toHaveLength(data.bones.length);
  });

  it("reads legacy Canvas-JSON files", () => {
    const legacy = JSON.stringify({
      nodes: [
        {
          id: "meta-1",
          type: "text",
          text: `<!-- AUTO-FISHBONE:META\n${JSON.stringify({ request: data.meta.rules, data })}\n-->`,
          x: -3000,
          y: -3000,
          width: 1,
          height: 1,
        },
      ],
      edges: [],
    });
    expect(store.parse(legacy)?.data.meta.topic).toBe(data.meta.topic);
  });

  it("ignores plain Excalidraw drawings", () => {
    expect(store.parse("---\nexcalidraw-plugin: parsed\n---\n")).toBeNull();
  });

  it("only auto-opens files with the configured suffix", () => {
    expect(matchesAutoOpenSuffix("AI发展史-fishidone.md", "fishidone.md")).toBe(true);
    expect(matchesAutoOpenSuffix("notes.md", "fishidone.md")).toBe(false);
  });
});
