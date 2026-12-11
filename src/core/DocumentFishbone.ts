/**
 * Parse a single note into a fishbone by reading order.
 *
 * Every Markdown heading becomes a big bone; the blocks under it (paragraphs,
 * lists, quotes, code blocks) become cards in the exact order they appear.
 * Frontmatter is ignored. This is completely local and never modifies the note.
 */
import {
  emptyLayout,
  ITEM_FORMAT_VERSION,
  uid,
  type Bone,
  type FishboneData,
  type FishboneRequest,
  type Item,
  type Theme,
  type TimelineNode,
} from "../model/types";

export interface DocumentFishboneOptions {
  maxSections: number;
  maxBlocks: number;
  maxChars: number;
}

interface Section {
  title: string;
  level: number;
  blocks: string[];
}

const THEMES: Theme[] = [
  { bg: "#f0f8ff", border: "#1890ff", text: "#0050b3" },
  { bg: "#f9f0ff", border: "#9254de", text: "#531dab" },
  { bg: "#f6ffed", border: "#52c41a", text: "#237804" },
  { bg: "#fff7e6", border: "#fa8c16", text: "#d46b08" },
  { bg: "#fff1f0", border: "#ff4d4f", text: "#cf1322" },
  { bg: "#e6fffb", border: "#13a8a8", text: "#006d75" },
  { bg: "#fff0f6", border: "#eb2f96", text: "#c41d7f" },
];

/** Strip a leading YAML frontmatter block. */
function withoutFrontmatter(content: string): string {
  const trimmed = content.replace(/^\uFEFF/, "");
  if (!/^---\s*\r?\n/.test(trimmed)) return trimmed;
  const lines = trimmed.split(/\r?\n/);
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---\s*$/.test(lines[i])) return lines.slice(i + 1).join("\n");
  }
  return trimmed;
}

/** Collapse a content block into a single short line suitable for a card. */
function cleanBlock(raw: string, maxChars: number): string {
  let text = raw
    .replace(/!?\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, "$1") // wikilinks → label
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1") // markdown links → label
    .replace(/`([^`]*)`/g, "$1") // inline code
    .replace(/(\*\*|__|\*|_|~~)/g, "") // emphasis
    .replace(/^[#>\s\-*+]+/, "") // leading markup
    .replace(/\s+/g, " ")
    .trim();
  if (text.length > maxChars) text = `${text.slice(0, maxChars)}…`;
  return text;
}

/**
 * Split the note into sections keyed by headings, preserving order. Text
 * before the first heading is collected into an implicit "正文" section.
 */
function parseSections(content: string, options: DocumentFishboneOptions): Section[] {
  const body = withoutFrontmatter(content);
  const lines = body.split(/\r?\n/);
  const sections: Section[] = [];
  let current: Section | null = null;
  let codeFence = false;

  const ensureSection = (title: string, level: number): Section => {
    if (current) return current;
    current = { title, level, blocks: [] };
    sections.push(current);
    return current;
  };

  let buffer: string[] = [];
  const flush = () => {
    const joined = buffer.join("\n").trim();
    buffer = [];
    if (joined && current) current.blocks.push(joined);
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!codeFence) flush();
      codeFence = !codeFence;
      buffer.push(line);
      continue;
    }
    if (!codeFence) {
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        flush();
        const title = heading[2].replace(/\s+#+\s*$/, "").trim();
        current = { title, level: heading[1].length, blocks: [] };
        sections.push(current);
        continue;
      }
      // A blank line ends the current paragraph / quote / code block.
      if (!line.trim()) {
        flush();
        continue;
      }
      // Each list item is its own card (a new item ends the previous one).
      if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
        flush();
        buffer.push(line);
        continue;
      }
    }
    if (!current && line.trim()) ensureSection("正文", 1);
    buffer.push(line);
  }
  flush();
  return sections.slice(0, options.maxSections);
}

/**
 * Build a FishboneData document from a note's Markdown source.
 * The returned structure can be handed straight to LayoutEngine / FishboneView.
 */
export function parseNoteToFishbone(
  title: string,
  sourcePath: string,
  content: string,
  options: DocumentFishboneOptions,
): FishboneData {
  const sections = parseSections(content, options);
  const bones: Bone[] = [];
  const timeline: TimelineNode[] = [];

  if (!sections.length) {
    sections.push({ title: "正文", level: 1, blocks: [] });
  }

  sections.forEach((section, index) => {
    const theme = THEMES[index % THEMES.length];
    const boneId = `doc-bone-${index}`;
    const items: Item[] = section.blocks.slice(0, options.maxBlocks).map((block, blockIndex) => ({
      id: uid(`doc-item-${index}`),
      label: cleanBlock(block.split("\n")[0], options.maxChars) || `内容 ${blockIndex + 1}`,
      text: block.split("\n").length > 1 ? cleanBlock(block, options.maxChars) : "",
      sourceNoteId: sourcePath,
    }));
    const bone: Bone = {
      id: boneId,
      axisId: `doc-axis-${index}`,
      axisName: section.title,
      filterSummary: `${section.blocks.length} 个内容块`,
      timeAnchor: "",
      side: index % 2 === 0 ? "up" : "down",
      title: section.title,
      theme,
      items,
    };
    bones.push(bone);
    timeline.push({ id: `doc-tick-${index}`, time: "", sortKey: index, boneIds: [boneId] });
  });

  const request: FishboneRequest = {
    topic: title,
    mainAxis: {
      id: "doc-main",
      name: "文档结构",
      logic: "or",
      conditions: [],
      theme: null,
      side: "auto",
      enabled: true,
    },
    subAxes: bones.map((bone) => ({
      id: bone.axisId,
      name: bone.axisName,
      logic: "or" as const,
      conditions: [],
      theme: bone.theme,
      side: bone.side === "up" ? ("up" as const) : ("down" as const),
      enabled: true,
    })),
    mapping: {
      titleTemplate: "{{title}}",
      labelSource: "",
      textTemplate: "",
      tagField: "tags",
      excerptLength: options.maxChars,
    },
    options: {
      maxNotesPerAxis: options.maxBlocks,
      timeFormat: "day",
      shape: "expand",
      linkLines: false,
      excerptMode: "none",
    },
  };

  return {
    meta: {
      topic: title,
      generatedAt: new Date().toISOString(),
      sourceNoteCount: bones.reduce((sum, bone) => sum + bone.items.length, 0),
      shape: "expand",
      rules: request,
      itemFormat: ITEM_FORMAT_VERSION,
    },
    timeline,
    bones,
    relations: [],
    layout: emptyLayout(),
  };
}
