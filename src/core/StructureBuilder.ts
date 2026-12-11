import { App, TFile } from "obsidian";
import {
  DEFAULT_THEMES,
  ITEM_FORMAT_VERSION,
  uid,
  type Bone,
  type FishboneData,
  type FishboneRequest,
  type FilterGroup,
  type Item,
  type NoteRecord,
  type Relation,
  type TimelineNode,
} from "../model/types";
import { AxisManager } from "./AxisManager";
import { FieldMapper } from "./FieldMapper";
import { LinkResolver } from "./LinkResolver";
import { TimeExtractor } from "./TimeExtractor";

/** Deterministic, fully local structure generation. */
export class StructureBuilder {
  constructor(
    private app: App,
    private axisManager: AxisManager,
    private timeExtractor: TimeExtractor,
    private fieldMapper: FieldMapper,
    private linkResolver: LinkResolver,
  ) {}

  async build(request: FishboneRequest): Promise<FishboneData> {
    const mainFiles = await this.axisManager.evaluate(request.mainAxis);
    const subHits = new Map<string, TFile[]>();
    for (const axis of request.subAxes) {
      subHits.set(axis.id, await this.axisManager.evaluate(axis));
    }

    const allFiles = new Map<string, TFile>();
    for (const file of mainFiles) allFiles.set(file.path, file);
    for (const list of subHits.values()) for (const file of list) allFiles.set(file.path, file);

    const notes = new Map<string, NoteRecord>();
    for (const file of Array.from(allFiles.values()).slice(0, 500)) {
      notes.set(file.path, await this.toNote(file, request));
    }

    const timeMap = new Map<string, number>();
    for (const file of mainFiles) {
      const info = this.timeExtractor.extract(file, request);
      timeMap.set(info.time, info.sortKey);
    }
    if (timeMap.size === 0) {
      for (const file of allFiles.values()) {
        const info = this.timeExtractor.extract(file, request);
        timeMap.set(info.time, info.sortKey);
      }
    }
    const timeline: TimelineNode[] = Array.from(timeMap.entries())
      .sort((a, b) => a[1] - b[1])
      .map(([time, sortKey]) => ({ id: uid("t"), time, sortKey, boneIds: [] }));

    const anchorFor = (note: NoteRecord): string => {
      let candidate = timeline[0];
      for (const node of timeline) {
        if (node.sortKey <= note.sortKey) candidate = node;
        else break;
      }
      return candidate?.id ?? "";
    };

    const bones: Bone[] = [];
    const itemIdByPath = new Map<string, string>();
    const usedPaths = new Set<string>();

    request.subAxes.forEach((axis, axisIndex) => {
      const hitPaths = new Set((subHits.get(axis.id) ?? []).map((file) => file.path));
      const groups = new Map<string, NoteRecord[]>();
      for (const path of hitPaths) {
        const note = notes.get(path);
        if (!note) continue;
        const anchor = anchorFor(note);
        if (!anchor) continue;
        if (!groups.has(anchor)) groups.set(anchor, []);
        groups.get(anchor)!.push(note);
        usedPaths.add(path);
      }

      // Cap the whole sub-axis, not each time-anchor fragment: after layout
      // merges fragments into one big bone, per-fragment caps would let a
      // single bone carry far more cards than the user configured.
      let remaining = Math.max(0, request.options.maxNotesPerAxis);
      for (const [anchor, groupNotes] of groups) {
        const sorted = groupNotes
          .sort((a, b) => b.sortKey - a.sortKey)
          .slice(0, remaining);
        if (sorted.length === 0) continue;
        remaining -= sorted.length;
        const theme = axis.theme ?? DEFAULT_THEMES[axisIndex % DEFAULT_THEMES.length];
        const side = axis.side === "auto" ? (axisIndex % 2 === 0 ? "up" : "down") : axis.side;
        const first = sorted[0];
        const bone: Bone = {
          id: uid("bone"),
          axisId: axis.id,
          axisName: axis.name,
          filterSummary: this.axisManager.summarize(axis),
          timeAnchor: anchor,
          side,
          title: first
            ? this.fieldMapper.render(request.mapping.titleTemplate, first)
            : axis.name,
          theme,
          items: [],
        };

        for (const note of sorted) {
          const item: Item = {
            id: uid("item"),
            // Cards show only the document title, plus the matched section when
            // a text-search condition hit a specific heading.
            label: note.basename,
            text: this.sectionFor(note, axis),
            time: note.time,
            sourceNoteId: note.path,
          };
          bone.items.push(item);
          itemIdByPath.set(note.path, item.id);
        }

        bones.push(bone);
        timeline.find((node) => node.id === anchor)?.boneIds.push(bone.id);
      }
    });

    const relations: Relation[] = [];
    const usedNotes = Array.from(usedPaths)
      .map((path) => notes.get(path))
      .filter((note): note is NoteRecord => Boolean(note));

    if (request.options.linkLines) {
      relations.push(...this.linkResolver.resolve(usedNotes, itemIdByPath));
    }

    const axesByAnchor = new Map<string, Set<string>>();
    for (const bone of bones) {
      if (!axesByAnchor.has(bone.timeAnchor)) axesByAnchor.set(bone.timeAnchor, new Set());
      axesByAnchor.get(bone.timeAnchor)!.add(bone.axisId);
    }
    for (const [anchor, axes] of axesByAnchor) {
      if (axes.size < 2) continue;
      const firstAxis = Array.from(axes)[0];
      const representative = bones.find(
        (bone) => bone.timeAnchor === anchor && bone.axisId === firstAxis,
      );
      if (representative) {
        relations.push({
          id: uid("rel"),
          from: representative.id,
          to: anchor,
          type: "cross-axis",
          label: "跨轴关联",
        });
      }
    }

    for (let index = 0; index < timeline.length - 1; index += 1) {
      relations.push({
        id: uid("rel"),
        from: timeline[index].id,
        to: timeline[index + 1].id,
        type: "evolution",
        label: "演进",
      });
    }

    return {
      meta: {
        topic: request.topic,
        generatedAt: new Date().toISOString(),
        sourceNoteCount: usedNotes.length,
        shape: request.options.shape,
        rules: request,
        itemFormat: ITEM_FORMAT_VERSION,
      },
      timeline,
      bones,
      relations,
    };
  }

  private async toNote(file: TFile, request: FishboneRequest): Promise<NoteRecord> {
    const cache = this.app.metadataCache.getFileCache(file);
    const fields = (cache?.frontmatter ?? {}) as Record<string, unknown>;
    const content = await this.app.vault.cachedRead(file).catch(() => "");
    const time = this.timeExtractor.extract(file, request);

    const tags = (cache?.tags ?? []).map((entry) => entry.tag);
    const frontmatterTags = fields[request.mapping.tagField];
    if (Array.isArray(frontmatterTags)) tags.push(...frontmatterTags.map(String));
    else if (typeof frontmatterTags === "string") tags.push(...frontmatterTags.split(/[\s,，]+/));

    let excerpt = "";
    if (request.options.excerptMode === "first-paragraph") {
      excerpt = this.fieldMapper.excerpt(content, request.mapping.excerptLength);
    } else if (request.options.excerptMode === "field") {
      excerpt = String(fields[request.mapping.labelSource] ?? "");
    }

    return {
      path: file.path,
      basename: file.basename,
      time: time.time,
      timeSource: time.timeSource,
      sortKey: time.sortKey,
      fields,
      content,
      excerpt,
      tags: Array.from(new Set(tags)),
      links: (cache?.links ?? []).map((link) => link.link),
      matchedAxes: [],
    };
  }

  /**
   * When a text-search condition matched inside a section, return that heading
   * so the card can read "document title - section title". Returns "" for
   * tag/folder/regex hits or when the match has no enclosing heading.
   */
  private sectionFor(note: NoteRecord, axis: FilterGroup): string {
    const searches = axis.conditions
      .filter((condition) => condition.kind === "text-search")
      .map((condition) => condition.expression.trim())
      .filter(Boolean);
    if (searches.length === 0) return "";

    const lower = note.content.toLowerCase();
    let hit = Number.POSITIVE_INFINITY;
    for (const needle of searches) {
      const index = lower.indexOf(needle.toLowerCase());
      if (index >= 0 && index < hit) hit = index;
    }
    if (!Number.isFinite(hit)) return "";

    let section = "";
    const headingPattern = /^(#{1,6})[ \t]+(.+?)[ \t]*$/gm;
    for (const match of note.content.matchAll(headingPattern)) {
      const start = match.index ?? 0;
      if (start > hit) break;
      section = (match[2] ?? "").replace(/[*_`~]/g, "").trim();
    }
    if (!section) return "";
    if (section.toLowerCase() === note.basename.toLowerCase()) return "";
    return section.length > 48 ? `${section.slice(0, 46)}…` : section;
  }
}
