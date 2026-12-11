/** Shared, deterministic fixtures for unit / integration tests. */
import type { FishboneData, FilterGroup, NoteRecord } from "../../src/model/types";

export function fileRef(path: string): { path: string } {
  return { path };
}

export function makeAxis(overrides: Partial<FilterGroup> = {}): FilterGroup {
  return {
    id: "axis-1",
    name: "论文线索",
    logic: "or",
    conditions: [
      { id: "c1", kind: "tag", expression: "#论文" },
      { id: "c2", kind: "folder", expression: "notes/literature" },
    ],
    theme: null,
    side: "auto",
    enabled: true,
    ...overrides,
  };
}

export function makeNote(overrides: Partial<NoteRecord> = {}): NoteRecord {
  return {
    path: "notes/1.md",
    basename: "1",
    time: "2024",
    timeSource: "frontmatter.date",
    sortKey: 1704067200000,
    fields: { tech: "Transformer" },
    content: "段落一。\n\n段落二。",
    excerpt: "段落一。",
    tags: ["#论文"],
    links: [],
    matchedAxes: ["axis-1"],
    ...overrides,
  };
}

export function makeData(overrides: Partial<FishboneData> = {}): FishboneData {
  const data: FishboneData = {
    meta: {
      topic: "鱼骨图测试",
      generatedAt: "2026-12-09T00:00:00.000Z",
      sourceNoteCount: 1,
      shape: "expand",
      rules: {} as FishboneData["meta"]["rules"],
    },
    timeline: [{ id: "t1", time: "2020", sortKey: 1, boneIds: ["b1"] }],
    bones: [
      {
        id: "b1",
        axisId: "axis-1",
        axisName: "论文线索",
        filterSummary: "#论文",
        timeAnchor: "t1",
        side: "up",
        title: "2020 · 论文",
        theme: { bg: "#f0f8ff", border: "#1890ff", text: "#0050b3" },
        items: [
          {
            id: "i1",
            label: "代表技术",
            text: "Transformer",
            time: "2020",
            sourceNoteId: "notes/1.md",
          },
        ],
      },
    ],
    relations: [{ id: "r1", from: "t1", to: "t1", type: "evolution" }],
    ...overrides,
  };
  return data;
}

/** Two axes, six items on the upper bone and one below — used for geometry checks. */
export function makeParallelData(): FishboneData {
  const data = makeData();
  data.bones[0].items = Array.from({ length: 6 }, (_, i) => ({
    id: `p-up-${i}`,
    label: `文档 ${i}`,
    text: i % 2 === 0 ? "章节" : "",
    time: "2023",
    sourceNoteId: `notes/up-${i}.md`,
  }));
  data.bones.push({
    ...data.bones[0],
    id: "b2",
    axisId: "axis-2",
    axisName: "第二轴",
    side: "down",
    items: [
      { id: "p-down-0", label: "另一篇", text: "", time: "2024", sourceNoteId: "notes/down-0.md" },
    ],
  });
  data.relations.push({ id: "wr-same", from: "p-up-0", to: "p-up-1", type: "wikilink" });
  return data;
}
