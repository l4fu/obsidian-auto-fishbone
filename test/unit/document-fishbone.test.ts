import { parseNoteToFishbone } from "../../src/core/DocumentFishbone";
import { LayoutEngine } from "../../src/render/LayoutEngine";

const OPTIONS = { maxSections: 12, maxBlocks: 20, maxChars: 60 };

describe("parseNoteToFishbone", () => {
  it("turns headings into bones and blocks into cards in reading order", () => {
    const note = [
      "---",
      "title: frontmatter should be ignored",
      "---",
      "# 背景",
      "第一段文字。",
      "- 列表一",
      "- 列表二",
      "## 方法",
      "方法正文。",
      "",
      "> 引用内容",
      "# 结论",
      "结论文字。",
    ].join("\n");
    const data = parseNoteToFishbone("标题", "notes/a.md", note, OPTIONS);
    expect(data.bones.map((bone) => bone.title)).toEqual(["背景", "方法", "结论"]);
    expect(data.bones[0].items.map((item) => item.label)).toEqual([
      "第一段文字。",
      "列表一",
      "列表二",
    ]);
    expect(data.bones[1].items.length).toBe(2);
    expect(data.meta.topic).toBe("标题");
    expect(data.meta.topic).not.toContain("frontmatter");
    expect(data.bones.every((bone) => bone.items.every((item) => item.sourceNoteId === "notes/a.md"))).toBe(true);
  });

  it("caps sections and blocks and truncates long text", () => {
    const note = Array.from({ length: 20 }, (_, i) => `# 章节${i}\n${"很长的文字".repeat(40)}`).join("\n");
    const data = parseNoteToFishbone("标题", "a.md", note, { maxSections: 3, maxBlocks: 1, maxChars: 20 });
    expect(data.bones.length).toBe(3);
    expect(data.bones[0].items.length).toBe(1);
    expect(data.bones[0].items[0].label.length).toBeLessThanOrEqual(21);
  });

  it("produces a layout with item cards even for an empty note", () => {
    const data = parseNoteToFishbone("空", "empty.md", "", OPTIONS);
    expect(data.bones.length).toBe(1);
    const model = new LayoutEngine().compute(data);
    expect(model.nodes.some((node) => node.kind === "item")).toBe(false);
    expect(model.nodes.some((node) => node.kind === "heading")).toBe(true);
  });
});
