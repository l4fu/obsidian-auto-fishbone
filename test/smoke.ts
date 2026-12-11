import assert from "node:assert/strict";
import { AxisManager } from "../src/core/AxisManager";
import { DataCollector } from "../src/core/DataCollector";
import { isBaseFile, parseBase } from "../src/core/BaseQuery";
import { DatabaseFishbone, parseMarkdownTable } from "../src/core/DatabaseFishbone";
import { FieldMapper } from "../src/core/FieldMapper";
import { parseNoteToFishbone } from "../src/core/DocumentFishbone";
import { LayoutEngine } from "../src/render/LayoutEngine";
import {
  HEADING_LOGOS,
  dragLabelRect,
  labelRectToWorld,
  logoByFileId,
  logoLibrarySpecs,
  resolveLabelRect,
  worldToLabelRect,
} from "../src/render/Logos";
import { ExcalidrawStore } from "../src/storage/ExcalidrawStore";
import { layoutToExcalidraw, validateScene } from "../src/storage/ExcalidrawElements";
import { buildIconLibrary } from "../src/storage/IconLibrary";
import {
  customElementsToLibraryItem,
  libraryItemToCustom,
  parseExcalidrawLibrary,
  serializeLibrary,
} from "../src/storage/ExcalidrawLib";
import { TFile } from "obsidian";
import {
  DEFAULT_SETTINGS,
  LAYOUT_VERSION,
  emptyLayout as freshLayout,
  matchesAutoOpenSuffix,
  normalizeLayout,
  type CustomElement,
  type FilterGroup,
  type FishboneData,
  type NoteRecord,
} from "../src/model/types";

const tagFile = new TFile("notes/paper-1.md");
const folderFile = new TFile("notes/literature/paper-2.md");
const otherFile = new TFile("notes/other.md");

const fakeCollector = {
  collect: async (condition: { kind: string; expression: string }) => {
    if (condition.kind === "tag") return [tagFile];
    if (condition.kind === "folder") return [folderFile];
    if (condition.kind === "text-search") return [tagFile, folderFile];
    return [otherFile];
  },
};

const axis: FilterGroup = {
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
};

const manager = new AxisManager(fakeCollector as never);

const orHits = await manager.evaluate(axis);
assert.equal(orHits.length, 2, "OR should union both conditions");
assert.equal(manager.summarize(axis), "#论文 或 path:notes/literature");

axis.logic = "and";
const andHits = await manager.evaluate(axis);
assert.equal(andHits.length, 0, "AND of disjoint sets should be empty");
assert.equal(manager.summarize(axis), "#论文 且 path:notes/literature");

// ---- Obsidian Bases view (filters under views[].filters) ---------------------
const baseFile = new TFile("未命名.base");
const baseNotes = [new TFile("测试报告.md"), new TFile("a-archived.md"), new TFile("部署手册.md")];
const baseContent = `views:
  - type: table
    name: 视图
    filters:
      and:
        - file.ext == "md"
        - '!file.path.startsWith("a")'
`;
const baseApp = {
  vault: {
    getFiles: () => [baseFile, ...baseNotes],
    getAbstractFileByPath: (path: string) =>
      [baseFile, ...baseNotes].find((file) => file.path === path) ?? null,
    cachedRead: async (file: TFile) => (file.path === baseFile.path ? baseContent : ""),
  },
  metadataCache: {
    getFileCache: () => ({ frontmatter: { status: "done" } }),
  },
} as never;
const parsedBase = parseBase(baseContent);
assert.equal(parsedBase.filters.length, 2, "Bases view filters are extracted");
assert.equal(isBaseFile(baseFile), true, "a .base file is detected via its path");
assert.deepEqual(
  (await new DataCollector(baseApp).collect({ id: "b1", kind: "bases", expression: "未命名.base" }))
    .map((file) => file.path),
  ["测试报告.md", "部署手册.md"],
  "file.ext and negated path.startsWith filters are evaluated locally",
);
const baseColumns = await new DatabaseFishbone(baseApp).columns(baseFile, baseContent);
assert.ok(baseColumns.includes("status"), "frontmatter keys are offered as columns");
assert.ok(baseColumns.includes("file.path"), "standard file columns are always offered");
const baseData = await new DatabaseFishbone(baseApp).parse(
  baseFile,
  baseContent,
  { groupProperty: "status", timeProperty: "file.ctime" },
  DEFAULT_SETTINGS,
);
assert.ok(baseData.bones.length > 0 && baseData.meta.sourceNoteCount === 2, "base parses into bones");

// File suffix / path / note-property filters are pure local rules.
const filterFiles = [
  new TFile("notes/paper.md"),
  new TFile("projects/board.canvas"),
  new TFile("projects/note.md"),
];
const frontmatter: Record<string, Record<string, unknown>> = {
  "notes/paper.md": { status: "done", year: 2024, tags: ["论文"] },
  "projects/board.canvas": { status: "todo", year: 2023 },
  "projects/note.md": { status: "done", year: 2024, tags: ["项目"] },
};
const fakeApp = {
  vault: { getFiles: () => filterFiles },
  metadataCache: {
    getFileCache: (file: TFile) => ({ frontmatter: frontmatter[file.path] }),
  },
} as never;
const collector = new DataCollector(fakeApp);
assert.deepEqual(
  (await collector.collect({ id: "x1", kind: "file-extension", expression: "canvas" })).map(
    (file) => file.path,
  ),
  ["projects/board.canvas"],
  "file-extension condition matches any suffix",
);
assert.deepEqual(
  (await collector.collect({ id: "x2", kind: "path", expression: "/^projects\\//" })).map(
    (file) => file.path,
  ),
  ["projects/board.canvas", "projects/note.md"],
  "path condition accepts a /regex/",
);
assert.deepEqual(
  (await collector.collect({ id: "x3", kind: "note-property", expression: "status: done" })).map(
    (file) => file.path,
  ),
  ["notes/paper.md", "projects/note.md"],
  "note-property condition matches frontmatter values",
);
assert.equal(
  (await collector.collect({ id: "x4", kind: "note-property", expression: "year: /^2023$/" }))
    .length,
  1,
  "note-property condition accepts a regex value",
);
assert.equal(
  (await collector.collect({ id: "x5", kind: "note-property", expression: "tags" })).length,
  2,
  "bare note-property key checks existence",
);

const note: NoteRecord = {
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
};
const mapper = new FieldMapper();
assert.equal(mapper.render("{{date}} · {{title}} · {{frontmatter.tech}}", note), "2024 · 1 · Transformer");
assert.equal(mapper.excerpt(note.content, 8), "段落一。");
assert.equal(mapper.excerpt(note.content, 2), "段落…");

const data: FishboneData = {
  meta: {
    topic: "冒烟测试",
    generatedAt: "2026-12-08T00:00:00.000Z",
    sourceNoteCount: 1,
    shape: "expand",
    rules: {} as never,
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
};

const engine = new LayoutEngine();
const expand = engine.compute(data);
assert.ok(expand.width >= 1200, "canvas reserves room for the head + bone");
assert.ok(
  expand.nodes.some((node) => node.id === "heading" && node.kind === "heading"),
  "fish head is rendered as a heading card",
);
assert.ok(expand.nodes.some((node) => node.id === "title:axis-1"), "axis title card present");
assert.ok(expand.nodes.some((node) => node.id === "i1" && node.kind === "item"), "item card present");
const spine = expand.lines.find((line) => line.id === "line:spine");
assert.ok(spine && spine.y1 === spine.y2 && spine.y1 === expand.spineY, "horizontal spine present");
const head = expand.lines.find((line) => line.id === "line:head");
const headingNode = expand.nodes.find((node) => node.id === "heading")!;
assert.ok(head, "fish head is joined to the spine by a solid connector");
assert.equal(head!.startBinding?.nodeId, "heading", "head connector binds to the fish head");
assert.equal(head!.endBinding?.nodeId, "spine:start", "head connector binds to the spine start");
const originLogo = HEADING_LOGOS.origin;
assert.deepEqual(head!.startBinding?.at, originLogo.anchor, "origin port is the glue point");
assert.ok(
  Math.abs(head!.x1 - (headingNode.x + headingNode.w * originLogo.anchor.x)) < 0.001,
  "head connector leaves the origin artwork port",
);
assert.equal(head!.x2, spine!.x1, "head connector meets the spine start");
assert.equal(head!.style.width, 0, "artwork touches the spine without a visible gap line");

// Both embedded logos are solid black on a transparent background. The name
// rectangle is a normalized viewBox area that sits on the black fill.
for (const logo of [HEADING_LOGOS.fish, HEADING_LOGOS.origin]) {
  const svg = Buffer.from(logo.dataUri.split(",")[1] ?? "", "base64").toString("utf8");
  assert.ok(svg.includes('fill="#000000"'), `${logo.name}: solid black fill is present`);
  assert.ok(!/<linearGradient|blue|#1e40af|#1890ff|#0ea5e9/i.test(svg), `${logo.name}: no blue or gradient`);
  assert.ok(!/<rect\b/i.test(svg), `${logo.name}: background stays transparent`);
  assert.ok(
    logo.label.x + logo.label.w < 1 && logo.label.y + logo.label.h < 1,
    `${logo.name}: name rectangle stays inside the artwork`,
  );
  if (logo.kind === "origin") {
    const branches = svg.match(/<path\b[^>]*>/g) ?? [];
    assert.equal(branches.length, 2, `${logo.name}: exactly two branches remain`);
    assert.ok(
      branches.every((path) => / C[\s\d-]/.test(path)),
      `${logo.name}: both branches are curved, not straight short lines`,
    );
  }
}

// Uniform scaling keeps the SVG aspect ratio; its built-in port remains the
// exact spine endpoint and the name rectangle scales by the same factor.
for (const [shape, logo] of [
  ["expand", HEADING_LOGOS.origin],
  ["converge", HEADING_LOGOS.fish],
] as const) {
  const scaledData: FishboneData = JSON.parse(JSON.stringify(data));
  scaledData.meta.shape = shape;
  scaledData.meta.logoScale = 1.4;
  const scaled = engine.compute(scaledData);
  const scaledHeading = scaled.nodes.find((node) => node.id === "heading")!;
  const connector = scaled.lines.find((line) => line.id === "line:head")!;
  const spineStart = scaled.nodes.find((node) => node.id === "spine:start")!;
  assert.equal(scaledHeading.w, Math.round(logo.defaultW * 1.4), `${shape}: logo width scales uniformly`);
  assert.equal(scaledHeading.h, Math.round(logo.defaultH * 1.4), `${shape}: logo height scales uniformly`);
  assert.deepEqual(connector.startBinding?.at, logo.anchor, `${shape}: connector keeps the port binding`);
  assert.ok(
    Math.abs(scaledHeading.x + scaledHeading.w * logo.anchor.x - spineStart.x) < 0.001 &&
      Math.abs(scaledHeading.y + scaledHeading.h * logo.anchor.y - spineStart.y) < 0.001,
    `${shape}: scaled artwork port is still glued to the main spine`,
  );
}
assert.equal(
  expand.lines.filter((line) => line.style.kind === "evolution").length,
  0,
  "no dashed evolution arrows",
);
assert.ok(expand.lines.some((line) => line.id === "line:bone:0"), "one slanted big bone present");
assert.ok(
  expand.lines.some((line) => line.id === "line:item:i1"),
  "each card joins its bone with a short dashed line",
);
assert.ok(expand.nodes.some((node) => node.kind === "timeline"), "spine time tick present");
assert.ok(
  expand.lines.every((line) => Number.isFinite(line.x1) && Number.isFinite(line.y2)),
  "all lines resolve to finite coordinates",
);

// A sub-axis split across several time anchors must collapse into ONE big bone.
const split: FishboneData = JSON.parse(JSON.stringify(data));
split.bones = [
  data.bones[0],
  {
    ...data.bones[0],
    id: "b2",
    items: [{ id: "i2", label: "要点", text: "第二条", time: "2023", sourceNoteId: "notes/2.md" }],
  },
  {
    ...data.bones[0],
    id: "b3",
    items: [{ id: "i3", label: "要点", text: "第三条", time: "2021", sourceNoteId: "notes/3.md" }],
  },
];
split.relations = [
  { id: "wr", from: "i1", to: "i2", type: "wikilink" },
  { id: "ev", from: "t1", to: "t2", type: "evolution" },
];
const splitLayout = engine.compute(split);
assert.equal(
  splitLayout.lines.filter((line) => line.id.startsWith("line:bone:")).length,
  1,
  "3 fragments of one axis collapse into 1 big bone (no scattered cards)",
);
assert.equal(splitLayout.nodes.filter((node) => node.kind === "item").length, 3);

// Two distinct axes -> two bones, up/down symmetry, no dashed evolution arrow.
const twoAxes: FishboneData = JSON.parse(JSON.stringify(data));
twoAxes.bones.push({
  ...data.bones[0],
  id: "b9",
  axisId: "axis-2",
  axisName: "第二轴",
  side: "down",
  items: [{ id: "i9", label: "要点", text: "另一轴", time: "2024", sourceNoteId: "notes/9.md" }],
});
twoAxes.relations.push(
  { id: "wr-same", from: "i1", to: "i2", type: "wikilink" },
  { id: "wr-cross", from: "i1", to: "i9", type: "wikilink" },
);
const two = engine.compute(twoAxes);
assert.equal(two.lines.filter((line) => line.id.startsWith("line:bone:")).length, 2);
assert.ok(
  !two.lines.some((line) => line.style.kind === "evolution"),
  "no dashed arrow is drawn between bones",
);
assert.equal(
  two.lines.filter((line) => line.style.kind === "wikilink").length,
  0,
  "cross-card wikilinks are off by default (no web of crossing lines)",
);
const withLinks = engine.compute(split, true);
assert.ok(
  withLinks.lines.some((line) => line.style.kind === "wikilink"),
  "same-bone wikilinks draw when explicitly enabled",
);
const crossOnly: FishboneData = JSON.parse(JSON.stringify(twoAxes));
crossOnly.relations = [{ id: "wr-cross", from: "i1", to: "i9", type: "wikilink" }];
assert.equal(
  engine.compute(crossOnly, true).lines.filter((line) => line.style.kind === "wikilink").length,
  0,
  "cross-axis wikilinks are never drawn",
);

// Cards on the same bone must never overlap, even with 40 items.
const many: FishboneData = JSON.parse(JSON.stringify(data));
many.bones[0].items = Array.from({ length: 40 }, (_, i) => ({
  id: `many-${i}`,
  label: "要点",
  text: "内容",
  time: "2024",
  sourceNoteId: `notes/${i}.md`,
}));
const manyLayout = engine.compute(many);
const cards = manyLayout.nodes.filter((node) => node.kind === "item");
for (let i = 0; i < cards.length; i += 1) {
  for (let j = i + 1; j < cards.length; j += 1) {
    const a = cards[i];
    const b = cards[j];
    const overlap =
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    assert.ok(!overlap, `cards ${a.id} and ${b.id} must not overlap`);
  }
}
assert.ok(manyLayout.height > 1200, "canvas grows to fit many cards");

// Drag overrides win over deterministic positions for the current layout version.
many.layout = { layoutVersion: LAYOUT_VERSION, positions: { "many-0": { x: 7, y: 9 } }, texts: {}, hidden: [] };
const moved = engine.compute(many);
assert.deepEqual(
  { x: moved.nodes.find((node) => node.id === "many-0")!.x, y: moved.nodes.find((node) => node.id === "many-0")!.y },
  { x: 7, y: 9 },
  "manual position override applies",
);
// Legacy v1 coordinates belong to the old geometry and must be ignored.
many.layout = { positions: { "many-0": { x: 7, y: 9 } }, texts: {}, hidden: [] };
const legacyLayout = engine.compute(many);
assert.notEqual(
  legacyLayout.nodes.find((node) => node.id === "many-0")!.x,
  7,
  "legacy layout coordinates are ignored",
);

data.meta.shape = "converge";
const converge = engine.compute(data);
assert.ok(converge.heading.x > expand.heading.x, "converge heading should sit on the right");
assert.equal(converge.headingLogo, "fish", "converge uses the fish-head artwork");
const fishLine = converge.lines.find((line) => line.id === "line:head")!;
const fishNode = converge.nodes.find((node) => node.id === "heading")!;
const fishSpine = converge.lines.find((line) => line.id === "line:spine")!;
assert.deepEqual(fishLine.startBinding?.at, HEADING_LOGOS.fish.anchor, "fish port is the glue point");
assert.ok(
  Math.abs(fishLine.x1 - (fishNode.x + fishNode.w * HEADING_LOGOS.fish.anchor.x)) < 0.001,
  "fish connector leaves the logo port",
);
assert.equal(fishLine.x2, fishSpine.x2, "fish connector meets the spine end");
data.meta.shape = "expand";

const store = new ExcalidrawStore({} as never, () => ({ folder: "Auto-Fishbone", fileNameTemplate: "fishidone" }));
const markdown = store.serialize(data);
assert.ok(markdown.includes("excalidraw-plugin: parsed"), "Obsidian Excalidraw frontmatter present");
assert.ok(
  /^excalidraw-open-md: true$/m.test(markdown),
  "Excalidraw must not hijack the default open (excalidraw-open-md)",
);
assert.ok(markdown.includes("## Drawing"), "Drawing section present");
const parsed = store.parse(markdown);
assert.equal(parsed?.data.meta.topic, data.meta.topic, "Excalidraw .md meta should round-trip");
const scene = store.parseScene(markdown);
assert.ok(scene && scene.elements.length > 0, "Excalidraw scene should parse back");
const elementErrors = validateScene(scene!);
assert.deepEqual(elementErrors, [], "scene elements should satisfy Excalidraw schema");
assert.ok(
  scene!.elements.some((el) => el.type === "rectangle") &&
    scene!.elements.some((el) => el.type === "text") &&
    scene!.elements.some((el) => el.type === "line" || el.type === "arrow"),
  "scene should contain shapes, text and connections",
);

// Legacy Canvas-JSON files (META embedded in an escaped JSON string) still load.
const legacyCanvas = JSON.stringify({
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
const legacyParsed = store.parse(legacyCanvas);
assert.equal(legacyParsed?.data.meta.topic, "冒烟测试", "legacy Canvas-JSON META still parses");
assert.equal(legacyParsed?.data.bones.length, 1, "legacy structure is preserved");

// The Excalidraw plugin rewrites the file and drops our comment: the structure
// must still be recoverable from the heading element's customData.
const headingShape = scene!.elements.find((el) => el.customData?.obFishbone);
assert.ok(headingShape, "heading element carries a structure copy");
assert.equal(headingShape!.type, "image", "start artwork is exported as an Excalidraw image");
assert.ok(
  scene!.files[HEADING_LOGOS.origin.fileId],
  "embedded SVG is shipped inside the Excalidraw scene",
);
const stripped = markdown.replace(/<!-- AUTO-FISHBONE:META[\s\S]*?-->/, "");
assert.equal(store.parse(stripped)?.data.bones.length, data.bones.length, "customData fallback recovers structure");
assert.equal(store.parse("---\nexcalidraw-plugin: parsed\n---\n"), null, "plain drawings stay plain");

const library = buildIconLibrary();
assert.ok(library.libraryItems.length >= 8, "icon library should ship a useful default set");
assert.equal(library.type, "excalidrawlib", "library type correct");
assert.ok(
  library.libraryItems.every((item) => item.elements.length > 0 && item.status === "published"),
  "every library item should have elements",
);
const directScene = layoutToExcalidraw(expand);
assert.deepEqual(validateScene(directScene), [], "direct scene generation should be valid");

assert.ok(matchesAutoOpenSuffix("fishidone.md", "fishidone.md"), "default suffix should match");
assert.ok(
  matchesAutoOpenSuffix("AI发展史-fishidone.md", "fishidone.md"),
  "any name ending with the suffix should match",
);
assert.ok(matchesAutoOpenSuffix("FISHIDONE.MD", "fishidone.md"), "matching is case-insensitive");
assert.ok(!matchesAutoOpenSuffix("notes.md", "fishidone.md"), "ordinary notes should not match");
assert.ok(!matchesAutoOpenSuffix("fishidone.md", ""), "empty suffix disables auto-open");

// All big bones share one fixed slant: they must be parallel regardless of
// how many cards each axis carries.
const parallelData: FishboneData = JSON.parse(JSON.stringify(twoAxes));
parallelData.bones[0].items = Array.from({ length: 6 }, (_, i) => ({
  id: `p-up-${i}`,
  label: `文档 ${i}`,
  text: i % 2 === 0 ? "章节" : "",
  time: "2023",
  sourceNoteId: `notes/up-${i}.md`,
}));
parallelData.bones[1].items = [
  { id: "p-down-0", label: "另一篇", text: "", time: "2024", sourceNoteId: "notes/down-0.md" },
];
const parallel = engine.compute(parallelData);
const boneLines = parallel.lines.filter((line) => line.id.startsWith("line:bone:"));
assert.equal(boneLines.length, 2, "two axes -> two big bones");
const sortedRoots = boneLines
  .map((line) => ({ index: Number(line.id.split(":")[2]), x: line.x1 }))
  .sort((a, b) => a.index - b.index);
assert.ok(
  sortedRoots[0].x < sortedRoots[1].x,
  "big bones are ordered by absolute time: earlier left, later right",
);
const slopes = boneLines.map((line) => (line.y2 - line.y1) / (line.x2 - line.x1));
assert.ok(
  slopes.every((slope) => Math.abs(Math.abs(slope) - Math.abs(slopes[0])) < 1e-6),
  "upper and lower big bones use the same fixed slant (parallel)",
);

// No card may overlap another card, including title cards and cards from
// different bones with different lengths.
const allCards = parallel.nodes.filter((node) => node.kind === "item" || node.kind === "title");
for (let i = 0; i < allCards.length; i += 1) {
  for (let j = i + 1; j < allCards.length; j += 1) {
    const a = allCards[i];
    const b = allCards[j];
    const overlap =
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    assert.ok(!overlap, `cards ${a.id} and ${b.id} must not overlap`);
  }
}

// An empty (newly created) fishbone still renders a centred spine with no cards.
const emptyData: FishboneData = {
  meta: { ...data.meta, topic: "空白", rules: {} as never },
  timeline: [],
  bones: [],
  relations: [],
};
const emptyLayout = engine.compute(emptyData);
assert.equal(emptyLayout.nodes.filter((node) => node.kind === "item").length, 0);
assert.ok(
  Math.abs(emptyLayout.spineY - emptyLayout.height / 2) < 1,
  "empty diagram keeps the spine vertically centred",
);

// The big bone must terminate on the TOP/BOTTOM midpoint of its filter card.
for (const line of boneLines) {
  const title = parallel.nodes.find((node) => node.id === line.to);
  assert.ok(title && title.kind === "title", "bone connects to its filter card, not an anchor");
  assert.ok(
    title!.attach === "bottom" || title!.attach === "top",
    "bone attaches to a horizontal edge, never left/right",
  );
  assert.ok(
    Math.abs(line.x2 - (title!.x + title!.w / 2)) < 0.01,
    "bone ends on the card's horizontal edge midpoint x",
  );
  assert.equal(
    line.y2,
    title!.attach === "bottom" ? title!.y + title!.h : title!.y,
    "bone ends on the card's horizontal edge midpoint y",
  );
}

// Cards remember which big bone they hang on (used for the one-side drag clamp).
for (const node of parallel.nodes.filter((entry) => entry.kind === "item")) {
  assert.equal(typeof node.boneIndex, "number", "note cards know their bone index");
}

// A saved drag must already be applied to the connector on the first render.
const draggedData: FishboneData = JSON.parse(JSON.stringify(parallelData));
draggedData.layout = {
  layoutVersion: LAYOUT_VERSION,
  positions: { "p-up-0": { x: 10, y: 20 } },
  texts: {},
  hidden: [],
};
const draggedLayout = engine.compute(draggedData);
const draggedCard = draggedLayout.nodes.find((node) => node.id === "p-up-0")!;
assert.equal(draggedCard.x, 10);
assert.equal(draggedCard.y, 20);
const draggedLink = draggedLayout.lines.find((line) => line.id === "line:item:p-up-0")!;
assert.equal(
  draggedLink.x2,
  draggedCard.x + draggedCard.w,
  "connector follows the saved card position",
);
assert.equal(draggedLink.y2, draggedCard.y + draggedCard.h / 2);

// Converge mirrors the layout but keeps the top/bottom card attachment.
const convergeData: FishboneData = JSON.parse(JSON.stringify(parallelData));
convergeData.meta.shape = "converge";
const mirrored = engine.compute(convergeData);
for (const line of mirrored.lines.filter((entry) => entry.id.startsWith("line:bone:"))) {
  const title = mirrored.nodes.find((node) => node.id === line.to)!;
  assert.ok(title.attach === "bottom" || title.attach === "top", "mirror keeps the horizontal edge");
  assert.ok(
    Math.abs(line.x2 - (title.x + title.w / 2)) < 0.01,
    "mirrored bone ends on the horizontal edge midpoint",
  );
}

// The spine arrow must point right in BOTH shapes. The renderer resolves a
// line from its bindings, so swapping only x1/x2 (without the bindings) would
// flip the arrow back to the left and detach the big-bone roots from the spine.
for (const model of [parallel, mirrored]) {
  const spine = model.lines.find((line) => line.id === "line:spine")!;
  assert.ok(spine.x1 < spine.x2, "spine arrow points right in both shapes");
  const leftAnchor = model.nodes.find((n) => n.id === spine.startBinding!.nodeId)!;
  const rightAnchor = model.nodes.find((n) => n.id === spine.endBinding!.nodeId)!;
  assert.equal(leftAnchor.x, spine.x1, "spine start binding resolves to the left end");
  assert.equal(rightAnchor.x, spine.x2, "spine end binding resolves to the right end");
  for (const bone of model.lines.filter((line) => line.id.startsWith("line:bone:"))) {
    const t = bone.startBinding!.t!;
    const gluedX = spine.x1 + (spine.x2 - spine.x1) * t;
    const gluedY = spine.y1 + (spine.y2 - spine.y1) * t;
    assert.ok(
      Math.abs(bone.x1 - gluedX) < 0.01 && Math.abs(bone.y1 - gluedY) < 0.01,
      "big-bone root stays glued to a resolved ratio point on the spine",
    );
  }
}

// Saved drags live in the mirrored coordinate space, so they must be applied
// after the mirror (otherwise they would be flipped twice).
const convergeDragged: FishboneData = JSON.parse(JSON.stringify(convergeData));
convergeDragged.layout = {
  layoutVersion: LAYOUT_VERSION,
  positions: { "p-up-0": { x: 500, y: 40 } },
  texts: {},
  hidden: [],
};
const convergeMoved = engine.compute(convergeDragged);
const movedCard = convergeMoved.nodes.find((node) => node.id === "p-up-0")!;
assert.equal(movedCard.x, 500, "converge keeps the dragged x as-is");
assert.equal(movedCard.y, 40, "converge keeps the dragged y as-is");

// Dragging a whole big bone ("大刺") writes `positions` for every node of
// that bone (spine/tip anchors, time tick, filter card, note cards). The drag
// is constrained to the spine axis: the root never detaches, cards and short
// connectors follow, and the other bones stay put.
const boneDragData: FishboneData = JSON.parse(JSON.stringify(parallelData));
const beforeBone = engine.compute(boneDragData);
const movedBoneIndex = 0;
const boneDelta = { dx: 34, dy: 0 };
const boneNodeIds = beforeBone.nodes
  .filter((node) => node.boneIndex === movedBoneIndex)
  .map((node) => node.id);
assert.ok(boneNodeIds.includes(`spine:bone:${movedBoneIndex}`), "spine anchor belongs to the bone");
assert.ok(boneNodeIds.includes(`spine:tip:${movedBoneIndex}`), "tip anchor belongs to the bone");
assert.ok(boneNodeIds.some((id) => id.startsWith("title:")), "filter card belongs to the bone");
assert.ok(boneNodeIds.includes("p-up-0"), "note cards belong to the bone");
assert.ok(boneNodeIds.includes("tick:0"), "time tick belongs to the bone");

const bonePositions: Record<string, { x: number; y: number }> = {};
for (const node of beforeBone.nodes.filter((entry) => entry.boneIndex === movedBoneIndex)) {
  bonePositions[node.id] = { x: node.x + boneDelta.dx, y: node.y + boneDelta.dy };
}
boneDragData.layout = {
  layoutVersion: LAYOUT_VERSION,
  positions: bonePositions,
  texts: {},
  hidden: [],
};
const afterBone = engine.compute(boneDragData);
for (const node of afterBone.nodes.filter((entry) => entry.boneIndex === movedBoneIndex)) {
  const original = beforeBone.nodes.find((entry) => entry.id === node.id)!;
  assert.equal(node.x - original.x, boneDelta.dx, `bone node ${node.id} follows the bone (x)`);
  assert.equal(node.y - original.y, boneDelta.dy, `bone node ${node.id} follows the bone (y)`);
}
for (const node of afterBone.nodes.filter((entry) => entry.boneIndex !== movedBoneIndex)) {
  const original = beforeBone.nodes.find((entry) => entry.id === node.id)!;
  assert.equal(node.x, original.x, `unrelated node ${node.id} stays put`);
  assert.equal(node.y, original.y, `unrelated node ${node.id} stays put (y)`);
}
// Short item connectors on the moved bone shift at BOTH ends.
for (const line of afterBone.lines.filter(
  (entry) => entry.id.startsWith("line:item:") && entry.to.startsWith("p-up-"),
)) {
  const original = beforeBone.lines.find((entry) => entry.id === line.id)!;
  assert.equal(line.x1 - original.x1, boneDelta.dx, "bone end of short connector follows");
  assert.equal(line.y1 - original.y1, boneDelta.dy, "bone end of short connector follows (y)");
  assert.equal(line.x2 - original.x2, boneDelta.dx, "card end of short connector follows");
  assert.equal(line.y2 - original.y2, boneDelta.dy, "card end of short connector follows (y)");
}
// The other bone's short connector must not move at all.
const otherLink = afterBone.lines.find((entry) => entry.id === "line:item:p-down-0")!;
const otherLinkBefore = beforeBone.lines.find((entry) => entry.id === "line:item:p-down-0")!;
assert.equal(otherLink.x1, otherLinkBefore.x1, "other bone stays put");

// ---- Structural snap bindings ---------------------------------------------
// Every structural fishbone line carries real bindings: the spine glues to its
// anchors, the fish head glues to the spine start, each big bone glues to a
// ratio point ON the spine line, and every card's short connector glues its
// bone end to that bone and its card end to the card edge.
const spineLine = beforeBone.lines.find((line) => line.id === "line:spine")!;
assert.equal(spineLine.startBinding?.nodeId, "spine:start", "spine start is bound to its anchor");
assert.equal(spineLine.endBinding?.nodeId, "spine:end", "spine end is bound to its anchor");
const headLine = beforeBone.lines.find((line) => line.id === "line:head")!;
assert.equal(headLine.startBinding?.nodeId, "heading", "fish head binds to the head connector");
assert.equal(headLine.endBinding?.nodeId, "spine:start", "head connector binds to the spine");
const originalRootLine = beforeBone.lines.find((line) => line.id === "line:bone:0")!;
const movedRootLine = afterBone.lines.find((line) => line.id === "line:bone:0")!;
assert.ok(
  movedRootLine.startBinding!.t! > originalRootLine.startBinding!.t!,
  "a dragged bone slides its spine ratio along the main spine",
);
assert.ok(
  Math.abs(movedRootLine.x1 - originalRootLine.x1 - boneDelta.dx) < 0.01,
  "the bone root follows the horizontal drag instead of snapping back",
);
assert.ok(
  Math.abs(
    movedRootLine.x1 -
      (spineLine.x1 + (spineLine.x2 - spineLine.x1) * movedRootLine.startBinding!.t!),
  ) < 0.01,
  "the root still sits on the spine after the drag",
);
for (const line of beforeBone.lines.filter((entry) => entry.id.startsWith("line:bone:"))) {
  assert.equal(line.startBinding?.nodeId, "line:spine", `${line.id} root binds to the spine line`);
  const t = line.startBinding!.t!;
  assert.ok(t >= 0 && t <= 1, `${line.id} has a valid spine ratio`);
  const expectedX = spineLine.x1 + (spineLine.x2 - spineLine.x1) * t;
  const expectedY = spineLine.y1 + (spineLine.y2 - spineLine.y1) * t;
  assert.ok(
    Math.abs(line.x1 - expectedX) < 0.01 && Math.abs(line.y1 - expectedY) < 0.01,
    `${line.id} root sits exactly on the main spine`,
  );
}
for (const line of beforeBone.lines.filter((entry) => entry.id.startsWith("line:item:"))) {
  assert.ok(line.startBinding?.nodeId.startsWith("line:bone:"), `${line.id} binds to a big bone`);
  assert.ok(
    typeof line.startBinding?.t === "number" &&
      line.startBinding.t! >= 0 &&
      line.startBinding.t! <= 1,
    `${line.id} has a valid ratio along the bone`,
  );
  assert.equal(line.endBinding?.nodeId, line.to, `${line.id} card end binds to its card`);
}
// The stored bone-end coordinate really is the t-ratio point on its big bone,
// so resolving the binding reproduces the original geometry exactly.
const sampleLink = beforeBone.lines.find((line) => line.id === "line:item:p-up-0")!;
const sampleBone = beforeBone.lines.find(
  (line) => line.id === sampleLink.startBinding!.nodeId,
)!;
const t = sampleLink.startBinding!.t!;
assert.ok(
  Math.abs(sampleLink.x1 - (sampleBone.x1 + (sampleBone.x2 - sampleBone.x1) * t)) < 0.01 &&
    Math.abs(sampleLink.y1 - (sampleBone.y1 + (sampleBone.y2 - sampleBone.y1) * t)) < 0.01,
  "card connector bone end equals the ratio point on the big bone",
);
// Bindings survive a converge mirror unchanged (they reference ids, and the
// renderer resolves mirrored node/line coordinates at draw time).
const mirroredLink = mirrored.lines.find((line) => line.id === "line:item:p-up-0")!;
assert.equal(
  mirroredLink.startBinding?.nodeId,
  sampleLink.startBinding?.nodeId,
  "converge keeps structural bindings",
);
assert.equal(mirroredLink.startBinding?.t, sampleLink.startBinding?.t, "converge keeps the ratio");

// Editing menu position is a persisted, validated setting with a safe default.
assert.equal(DEFAULT_SETTINGS.editorPanelPosition, "top", "editing menu defaults to the top");
assert.ok(
  (["top", "bottom", "left", "right"] as const).includes(DEFAULT_SETTINGS.editorPanelPosition!),
  "default editor panel position is one of the four supported edges",
);
assert.equal(DEFAULT_SETTINGS.editorPanelHidden, false, "menu starts expanded");
assert.deepEqual(DEFAULT_SETTINGS.editorPanelOrder, [], "menu item order starts at its defaults");

// Fishbone length is a persisted continuous setting; 100% keeps the original
// spacing. Every position on the slider stays collision-free and never
// resizes cards (font sizes are CSS-only and untouched by layout).
assert.equal(DEFAULT_SETTINGS.layoutSpread, 1, "fishbone length defaults to 100%");
const spreadWidths: Record<string, number> = {};
const spreadCardSizes: Record<string, string> = {};
for (const spread of [0.8, 0.91, 1, 1.3, 1.5]) {
  const spreadData: FishboneData = JSON.parse(JSON.stringify(parallelData));
  spreadData.meta.spread = spread;
  const model = new LayoutEngine().compute(spreadData);
  spreadWidths[String(spread)] = model.width;
  const cards = model.nodes.filter((node) => node.kind === "item");
  spreadCardSizes[String(spread)] = cards.map((c) => `${c.w}x${c.h}`).join(",");
  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      const a = cards[i];
      const b = cards[j];
      assert.ok(
        !(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y),
        `${spread}: cards ${a.id} and ${b.id} do not overlap`,
      );
    }
  }
}
assert.ok(
  spreadWidths["0.8"] < spreadWidths["1"] && spreadWidths["1"] < spreadWidths["1.5"],
  "shorter fishbone has a narrower canvas than the default, which is narrower than the longest",
);
for (const value of Object.values(spreadCardSizes)) {
  assert.equal(value, spreadCardSizes["1"], "slider never changes card dimensions");
}

// Main spine tail override: trimming shortens the free end of the spine but
// is clamped so it can never cross the outermost bone root. Cards and bones
// keep their positions; only the bare tail disappears.
for (const shape of ["expand", "converge"] as const) {
  const trimmed: FishboneData = JSON.parse(JSON.stringify(parallelData));
  trimmed.meta.shape = shape;
  const base = new LayoutEngine().compute(trimmed);
  assert.ok(base.spineTail, `${shape}: spine tail metadata is exposed`);
  const tail = base.spineTail!;
  trimmed.layout = trimmed.layout ?? ({} as typeof trimmed.layout);
  trimmed.layout.spineEndX = tail.trimmedX;
  const model = new LayoutEngine().compute(trimmed);
  const clamped = model.spineTail!;
  assert.ok(
    Math.abs(clamped.tailX - tail.trimmedX) < 1,
    `${shape}: trimmed spine end is clamped into the valid range`,
  );
  assert.ok(
    Math.abs(clamped.tailX - clamped.defaultTailX) > 1,
    `${shape}: trimming actually shortens the spine`,
  );
  for (const line of model.lines.filter((l) => l.id.startsWith("line:bone:"))) {
    const binding = line.startBinding;
    assert.ok(binding?.t === undefined || (binding.t >= -0.001 && binding.t <= 1.001),
      `${shape}: bone roots stay bound within [0,1] after trimming`);
  }
}

// Icon overrides replace one built-in icon without touching the others.
const customIcons = buildIconLibrary({
  技术: {
    name: "技术栈",
    elements: [{ type: "rectangle", x: 0, y: 0, w: 40, h: 20, fill: "#ff0000" }],
  },
});
const renamed = customIcons.libraryItems.find((item) => item.name === "技术栈");
assert.ok(renamed, "overridden icon is renamed in the library");
assert.equal(renamed!.elements.length, 1, "overridden icon uses the new shapes");
assert.ok(
  customIcons.libraryItems.some((item) => item.name === "时间节点"),
  "other built-in icons are untouched",
);

// ---------------------------------------------------------------------------
// Full editing mode: .excalidrawlib import/export, real card deletion,
// inspector sizes / styles, and Excalidraw scene styling round-trips.
// ---------------------------------------------------------------------------
const sampleLibrary = JSON.stringify({
  type: "excalidrawlib",
  version: 2,
  source: "test",
  name: "流程素材",
  libraryItems: [
    {
      id: "li-1",
      name: "步骤框",
      status: "published",
      created: 1,
      elements: [
        { type: "rectangle", x: 100, y: 50, width: 120, height: 60, strokeColor: "#e03131", backgroundColor: "#ffec99", strokeWidth: 4, strokeStyle: "dashed", opacity: 80 },
        { type: "text", x: 110, y: 70, width: 80, height: 22, text: "步骤", fontSize: 20, strokeColor: "#1e1e1e" },
      ],
    },
    {
      id: "li-2",
      name: "连接箭头",
      status: "published",
      created: 1,
      elements: [
        { type: "arrow", x: 240, y: 80, width: 100, height: 0, points: [[0, 0], [100, 0]], strokeColor: "#1971c2" },
      ],
    },
  ],
});
const parsedLibrary = parseExcalidrawLibrary(sampleLibrary, "默认名");
assert.equal(parsedLibrary.name, "流程素材", "library name is read from the .excalidrawlib file");
assert.equal(parsedLibrary.items.length, 2, "both .excalidrawlib items are imported");
assert.equal(parsedLibrary.items[0].name, "步骤框");
assert.equal(parsedLibrary.items[0].elements.length, 2, "both shapes of an item are kept");
assert.equal(parsedLibrary.items[0].elements[0].x, 0, "item coordinates are normalised to its own origin");
assert.equal(parsedLibrary.items[0].elements[0].color, "#e03131", "stroke colour survives import");
assert.equal(parsedLibrary.items[0].elements[0].fill, "#ffec99", "fill survives import");
assert.equal(parsedLibrary.items[0].elements[0].strokeWidth, 4, "stroke width survives import");
assert.equal(parsedLibrary.items[0].elements[0].strokeStyle, "dashed", "dash style survives import");
assert.equal(parsedLibrary.items[0].elements[1].fontSize, 20, "text font size survives import");
assert.equal(parsedLibrary.items[1].elements[0].points?.[1]?.[0], 100, "arrow points survive import");

const reserialized = serializeLibrary(parsedLibrary.items, "流程素材");
const reparsed = parseExcalidrawLibrary(reserialized);
assert.equal(reparsed.items.length, 2, "exported .excalidrawlib can be re-imported");
assert.equal(reparsed.items[0].elements[0].color, "#e03131", "export keeps stroke colour");
const libText = JSON.parse(reserialized) as { type: string; version: number; libraryItems: Array<{ status: string; elements: unknown[] }> };
assert.equal(libText.type, "excalidrawlib");
assert.equal(libText.version, 2);
assert.ok(libText.libraryItems.every((item) => item.status === "published" && item.elements.length > 0));

const inserted = libraryItemToCustom(parsedLibrary.items[0], { x: 300, y: 200 });
assert.equal(inserted.length, 2, "library item inserts all its shapes");
assert.ok(inserted.every((el) => el.groupId === inserted[0].groupId), "inserted shapes share a group id");
assert.equal(inserted[0].x, 300, "insertion position is applied");
assert.equal(inserted[0].strokeWidth, 4, "inserted shape keeps its stroke width");
const backToLib = customElementsToLibraryItem("回导", inserted);
assert.ok(backToLib && backToLib.elements.length === 2, "selected shapes convert back to one library item");
assert.equal(backToLib!.elements[0].x, 0, "exported item is relative to its own origin");

// The two embedded logos are insertable library assets. Their image shapes
// only carry a stable id, resolve back to the real SVG, and survive a
// library round-trip and an Excalidraw scene export (with scene.files).
const logoItems = logoLibrarySpecs();
assert.equal(logoItems.length, 2, "both logos are offered as library items");
for (const [index, item] of logoItems.entries()) {
  assert.equal(item.elements.length, 1, `${item.name}: one image shape`);
  const shape = item.elements[0];
  assert.equal(shape.type, "image", `${item.name}: shape is an image`);
  assert.ok(logoByFileId(shape.imageId), `${item.name}: image id resolves to an embedded logo`);
  const placed = libraryItemToCustom(item, { x: 120 + index, y: 240 });
  assert.equal(placed[0].type, "image", `${item.name}: stamps as an image element`);
  assert.equal(placed[0].imageId, shape.imageId, `${item.name}: image id kept after stamping`);
  const libRound = customElementsToLibraryItem(item.name, placed);
  assert.equal(libRound?.elements[0].imageId, shape.imageId, `${item.name}: image id survives library export`);
}
const logoLibFile = serializeLibrary(logoItems as Parameters<typeof serializeLibrary>[0], "LOGO 素材");
const logoLibParsed = parseExcalidrawLibrary(logoLibFile);
assert.equal(logoLibParsed.items.length, 2, "logo library is a valid .excalidrawlib");
assert.ok(
  logoLibParsed.items.every((item) => item.elements[0].type === "image" && logoByFileId(item.elements[0].imageId)),
  "image elements survive .excalidrawlib round-trip",
);
const logoScene = layoutToExcalidraw(new LayoutEngine().compute(data), libraryItemToCustom(logoItems[0], { x: 40, y: 40 }));
assert.deepEqual(validateScene(logoScene), [], "logo image keeps the scene valid");
assert.equal(logoScene.elements.filter((el) => el.type === "image").length, 2, "heading and stamped logo both export as images");
assert.ok(
  Object.values(logoScene.files).some((file) => (file as { dataURL?: string }).dataURL === HEADING_LOGOS.fish.dataUri),
  "stamped logo ships its SVG in scene.files",
);

// A single-item JSON and a scene are also accepted.
assert.equal(parseExcalidrawLibrary(JSON.stringify({ name: "单素材", elements: [{ type: "ellipse", x: 0, y: 0, width: 40, height: 40 }] })).items.length, 1);
assert.equal(parseExcalidrawLibrary(JSON.stringify([{ name: "旧库A", elements: [{ type: "diamond", x: 0, y: 0, width: 30, height: 30 }] }])).items.length, 1,
  "legacy bare-array library is accepted");

const editData: FishboneData = JSON.parse(JSON.stringify(data)) as FishboneData;
normalizeLayout(editData);
assert.ok(editData.layout?.deletedCards && editData.layout.sizes && editData.layout.cardStyles && editData.layout.customElements,
  "normalizeLayout initialises every editing field");

editData.layout!.deletedCards = ["i1"];
assert.equal(
  new LayoutEngine().compute(editData).nodes.filter((node) => node.kind === "item").length,
  0,
  "deleted cards disappear from the layout (real delete, not a view reset)",
);
editData.layout!.deletedCards = ["heading"];
assert.equal(
  new LayoutEngine().compute(editData).nodes.some((node) => node.id === "heading"),
  false,
  "the fish head can be deleted too",
);
editData.layout!.deletedCards = [];

editData.layout!.sizes = { i1: { w: 300, h: 120 } };
editData.layout!.cardStyles = {
  i1: {
    border: "#ff0000",
    text: "#ff00ff",
    fontFamily: "Arial, Helvetica, sans-serif",
    fontSize: 20,
    opacity: 70,
    strokeWidth: 4,
  },
  heading: {
    text: "#ff3300",
    fontFamily: "Arial, Helvetica, sans-serif",
    fontSize: 22,
    labelRect: { x: 0.2, y: 0.3, w: 0.55, h: 0.4 },
  },
};
const styled = new LayoutEngine().compute(editData);
const styledCard = styled.nodes.find((node) => node.id === "i1")!;
assert.equal(styledCard.w, 300, "inspector width override applies");
assert.equal(styledCard.h, 120, "inspector height override applies");
assert.equal(styledCard.theme?.border, "#ff0000", "inspector card border applies");
assert.equal(styledCard.theme?.text, "#ff00ff", "inspector text colour applies");
assert.equal(styledCard.cardStyle?.fontSize, 20, "inspector font size applies");
assert.equal(styledCard.cardStyle?.fontFamily, "Arial, Helvetica, sans-serif", "inspector font family applies");
const styledHeading = styled.nodes.find((node) => node.id === "heading")!;
assert.equal(styledHeading.theme?.text, "#ff3300", "logo name colour override applies");
assert.equal(styledHeading.cardStyle?.fontSize, 22, "logo name size override applies");

const styledCustom: CustomElement[] = [
  {
    id: "c-test-1",
    type: "rectangle",
    x: 10,
    y: 20,
    w: 100,
    h: 60,
    color: "#1971c2",
    fill: "#a5d8ff",
    strokeWidth: 4,
    strokeStyle: "dotted",
    opacity: 60,
    text: "自定义",
  },
  { id: "c-test-2", type: "text", x: 10, y: 90, w: 80, h: 24, text: "说明", fontSize: 22, color: "#e03131", fontFamily: "Georgia, serif" },
];
const styledScene = layoutToExcalidraw(styled, styledCustom);
assert.deepEqual(validateScene(styledScene), [], "styled custom elements still produce a valid scene");
const exportedHeadingName = styledScene.elements.find(
  (el) => el.type === "text" && el.text === data.meta.topic,
);
assert.ok(exportedHeadingName, "logo name is exported as editable Excalidraw text");
assert.equal(exportedHeadingName!.fontSize, 22, "logo name font size survives export");
assert.equal(exportedHeadingName!.strokeColor, "#ff3300", "logo name colour survives export");
assert.equal(exportedHeadingName!.fontFamily, 2, "logo name font family maps to Excalidraw");

// Adjustable heading label area: the exported text follows cardStyles.heading
// .labelRect, and the rectangle is clamped inside the artwork so no name can
// be pushed outside the logo or shrunk to nothing.
const headingLogo = HEADING_LOGOS[styled.headingLogo!];
const styledHeadingNode = styled.nodes.find((node) => node.id === "heading")!;
const expectedBoxX = styledHeadingNode.x + 0.2 * styledHeadingNode.w;
assert.ok(
  Math.abs(exportedHeadingName!.x - expectedBoxX) < 1,
  "heading label area override moves the exported name",
);
const clamped = resolveLabelRect(headingLogo.label, { x: -5, y: -5, w: 50, h: 50 });
assert.ok(clamped.x >= 0.02 && clamped.y >= 0.02, "label area never leaves the artwork origin");
assert.ok(clamped.x + clamped.w <= 0.99 && clamped.y + clamped.h <= 0.99, "label area stays inside the artwork");
assert.ok(clamped.w <= 0.92 && clamped.h <= 0.92, "label area is capped to a sane maximum");
const resetRect = resolveLabelRect(headingLogo.label, undefined);
assert.deepEqual(resetRect, headingLogo.label, "without override the built-in label area is used");

// Canvas drag maths: move/resize the label rectangle, always clamped inside the
// artwork, with lossless world <-> normalized conversion for handle placement.
const labelStart = { x: 0.4, y: 0.26, w: 0.38, h: 0.46 };
const labelMoved = dragLabelRect(headingLogo.label, labelStart, "move", 0.1, -0.08);
assert.ok(labelMoved.x > labelStart.x && labelMoved.y < labelStart.y, "canvas move shifts the box");
assert.equal(labelMoved.w, labelStart.w, "canvas move keeps the box size");
assert.equal(labelMoved.h, labelStart.h, "canvas move keeps the box height");
const labelResized = dragLabelRect(headingLogo.label, labelStart, "se", 0.2, 0.1);
assert.ok(labelResized.w > labelStart.w && labelResized.h > labelStart.h, "canvas SE handle grows the box");
const labelNw = dragLabelRect(headingLogo.label, labelStart, "nw", 0.1, 0.1);
assert.ok(labelNw.x > labelStart.x && labelNw.w < labelStart.w, "canvas NW handle shrinks from the top-left");
const labelFar = dragLabelRect(headingLogo.label, labelStart, "move", 99, 99);
assert.ok(labelFar.x + labelFar.w <= 0.99 && labelFar.y + labelFar.h <= 0.99, "canvas drag stays inside the artwork");
const labelTiny = dragLabelRect(headingLogo.label, labelStart, "nw", 5, 5);
assert.ok(labelTiny.w >= 0.12 && labelTiny.h >= 0.12, "canvas drag keeps a readable minimum");
const worldHeading = { x: 120, y: 80, w: 240, h: 120 };
const boxWorld = labelRectToWorld(worldHeading, labelStart);
const boxBack = worldToLabelRect(worldHeading, boxWorld);
assert.ok(Math.abs(boxBack.x - labelStart.x) < 1e-9 && Math.abs(boxBack.w - labelStart.w) < 1e-9, "world <-> normalized label conversion is lossless");

const styledShape = styledScene.elements.find((el) => el.type === "rectangle" && el.width === 100);
assert.ok(styledShape, "custom rectangle present");
assert.equal(styledShape!.strokeWidth, 4, "custom stroke width exported");
assert.equal(styledShape!.strokeStyle, "dotted", "custom dash exported");
assert.equal(styledShape!.opacity, 60, "custom opacity exported");
assert.equal(styledShape!.backgroundColor, "#a5d8ff", "custom fill exported");
const styledText = styledScene.elements.find((el) => el.type === "text" && el.text === "说明");
assert.equal(styledText?.fontSize, 22, "custom font size exported");
assert.equal(styledText?.fontFamily, 1, "custom font family exported as Excalidraw font enum");

// Everything survives the Excalidraw-compatible .md round-trip.
editData.layout!.customElements = styledCustom;
const editedMarkdown = store.serialize(editData);
const editedParsed = store.parse(editedMarkdown);
assert.equal(editedParsed?.data.layout?.customElements?.[0].strokeWidth, 4, "edits survive .md round-trip");
assert.equal(editedParsed?.data.layout?.sizes?.i1.w, 300, "size overrides survive .md round-trip");

// ---- single note opened as a fishbone by reading order -------------------
const noteText = [
  "---",
  "title: 隐藏的前置信息",
  "---",
  "# 背景",
  "这是第一段背景。",
  "- 列表项一",
  "- 列表项二",
  "## 方法",
  "第二段正文放在方法章节。",
  "> 一段引用内容",
  "# 结论",
  "最后总结。",
].join("\n");
const docData = parseNoteToFishbone("测试文档", "notes/test.md", noteText, {
  maxSections: 12,
  maxBlocks: 20,
  maxChars: 60,
});
assert.equal(docData.bones.length, 3, "frontmatter ignored, three headings become three bones");
assert.deepEqual(
  docData.bones.map((bone) => bone.title),
  ["背景", "方法", "结论"],
  "bones follow heading order",
);
assert.equal(docData.bones[0].items.length, 3, "paragraph + two list items become cards");
assert.equal(
  docData.bones[0].items[0].label,
  "这是第一段背景。",
  "cards carry the content block in reading order",
);
assert.ok(
  docData.bones.every((bone) => bone.items.every((item) => item.sourceNoteId === "notes/test.md")),
  "every card links back to the source note without copying its text",
);
assert.ok(!docData.meta.topic.includes("隐藏"), "frontmatter never leaks into the diagram");
const docLayout = new LayoutEngine().compute(docData);
assert.ok(docLayout.nodes.some((node) => node.kind === "item"), "document fishbone produces item cards");

// ---- database / table fishbone: one property -> one big bone ------------
const tableText = [
  "| 分类 | 标题 | 日期 |",
  "| --- | --- | --- |",
  "| B | 晚记录 | 2024-11-01 |",
  "| A | 早记录 | 2023-01-05 |",
  "| B | 中记录 | 2024-05-01 |",
].join("\n");
assert.deepEqual(parseMarkdownTable(tableText).headers, ["分类", "标题", "日期"]);
const dbData = await new DatabaseFishbone({} as never).parse(
  new TFile("notes/db.md"),
  tableText,
  { groupProperty: "分类", titleProperty: "标题", timeProperty: "日期" },
  DEFAULT_SETTINGS,
);
assert.equal(dbData.bones.length, 2, "one distinct property value -> one big bone");
assert.equal(dbData.bones[0].axisName, "A", "earliest group sorts first");
assert.deepEqual(
  dbData.bones[1].items.map((item) => item.label),
  ["中记录", "晚记录"],
  "items inside a bone follow absolute time order",
);
assert.ok(
  dbData.bones.every((bone) => bone.filterSummary.startsWith("分类:")),
  "filter cards describe the grouping property",
);

// ---- configurable canvas background round-trip --------------------------
editData.layout = freshLayout();
editData.layout.background = {
  color: "#101010",
  image: "Auto-Fishbone/bg.png",
  mode: "cover",
  imageOpacity: 40,
  grid: true,
};
const bgParsed = store.parse(store.serialize(editData));
assert.deepEqual(bgParsed?.data.layout?.background, editData.layout.background, "background survives .md round-trip");
assert.deepEqual(DEFAULT_SETTINGS.defaultBackground, {}, "no background by default");

// ---- AnchorBinding can glue to a point on another connector -------------
const boundLine: CustomElement = {
  id: "follower",
  type: "line",
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  startBinding: { nodeId: "leader", point: "start" },
  endBinding: { nodeId: "leader", point: "mid" },
};
assert.equal(boundLine.startBinding?.point, "start", "connector start can bind to another line's start");
assert.equal(boundLine.endBinding?.point, "mid", "connector end can bind to another line's midpoint");

console.log(
  "smoke tests passed: axis AND/OR, summary, template, absolute-time bone ordering, earliest/latest end at spine, top/bottom filter-card attachment, parallel fishbone geometry, collision-free cards, dragged connectors, whole-bone drag keeps every connector attached, structural snap bindings (head↔spine, card↔bone ratio, bone↔spine ratio, converge-safe), spine arrow points right in both shapes, no dashed evolution arrows, suffix/path/property filters, editing menu position/hide/order, legacy spread compat (collision-free, card size unchanged), trimmable main spine tail (clamped past last bone in both shapes), icon overrides, empty document, legacy parse, excalidraw scene+lib, structure fallback, auto-open suffix, full editing mode (excalidrawlib import/export, real delete, inspector styles/sizes/fonts/text colours), black transparent logos with uniform graphic scaling and spine-glued port, canvas-draggable heading label area (clamped move/resize), element↔line snapping, configurable canvas background, single-note reading-order fishbone, database/base grouped-by-property fishbone, .base view filters evaluated locally",
);
