import { AxisManager } from "../../src/core/AxisManager";
import { fileRef, makeAxis } from "../fixtures/data";

/** Minimal collector; AxisManager only needs `collect()`. */
function managerWith(tagged: string[], folders: string[]) {
  const collector = {
    collect: async (condition: { kind: string; expression: string }) => {
      if (condition.kind === "tag") return tagged.map(fileRef);
      if (condition.kind === "folder") return folders.map(fileRef);
      return [];
    },
  };
  return new AxisManager(collector as never);
}

describe("AxisManager", () => {
  const manager = managerWith(["notes/paper-1.md"], ["notes/literature/paper-2.md"]);

  it("OR unions the hits of every condition", async () => {
    const hits = await manager.evaluate(makeAxis({ logic: "or" }));
    expect(hits.map((file) => file.path).sort()).toEqual([
      "notes/literature/paper-2.md",
      "notes/paper-1.md",
    ]);
  });

  it("AND keeps only files matched by all conditions", async () => {
    expect(await manager.evaluate(makeAxis({ logic: "and" }))).toEqual([]);
  });

  it("de-duplicates a file matched by several conditions", async () => {
    const both = managerWith(["notes/shared.md"], ["notes/shared.md"]);
    const hits = await both.evaluate(makeAxis({ logic: "or" }));
    expect(hits).toHaveLength(1);
    expect(hits[0].path).toBe("notes/shared.md");
  });

  it("skips disabled axes and empty condition lists", async () => {
    expect(await manager.evaluate(makeAxis({ enabled: false }))).toEqual([]);
    expect(await manager.evaluate(makeAxis({ conditions: [] }))).toEqual([]);
  });

  it("summarizes conditions with the configured logic", () => {
    expect(manager.summarize(makeAxis({ logic: "or" }))).toBe("#论文 或 path:notes/literature");
    expect(manager.summarize(makeAxis({ logic: "and" }))).toBe("#论文 且 path:notes/literature");
    expect(manager.summarize(makeAxis({ conditions: [] }))).toBe("（无条件）");
  });
});
