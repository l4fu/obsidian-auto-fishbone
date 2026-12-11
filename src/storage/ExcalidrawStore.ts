import { App, TFile } from "obsidian";
import { normalizeLayout, type FishboneData, type FishboneRequest } from "../model/types";
import { LayoutEngine } from "../render/LayoutEngine";
import { coerceScene, layoutToExcalidraw, type ExcalidrawScene } from "./ExcalidrawElements";

const META_PREFIX = "<!-- AUTO-FISHBONE:META\n";
const META_SUFFIX = "\n-->";
const DRAW_START = "```json";
const DRAW_END = "```";

export interface StoredFishbone {
  request: FishboneRequest;
  data: FishboneData;
}

/** Where newly generated diagrams are written. */
export interface StoreLocation {
  folder: string;
  fileNameTemplate: string;
}

/**
 * Reads/writes Obsidian-Excalidraw-compatible Markdown files.
 * The file carries a standard Excalidraw scene in a ```json codeblock (so the
 * Excalidraw plugin can open it) plus an AUTO-FISHBONE metadata comment (so
 * this plugin can restore axes, edits and viewport).
 */
export class ExcalidrawStore {
  constructor(private app: App, private location: () => StoreLocation) {}

  private defaultPath(data: FishboneData): string {
    const loc = this.location();
    const topic = (data.meta.topic || "fishbone").replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
    const raw = (loc.fileNameTemplate || "fishidone").replace(/\{\{\s*topic\s*\}\}/g, topic);
    const name = raw
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\.md$/i, "")
      .trim() || "fishidone";
    const folder = (loc.folder || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    return folder ? `${folder}/${name}.md` : `${name}.md`;
  }

  async save(data: FishboneData, targetPath?: string): Promise<TFile> {
    // An explicit target (regenerate / manual edits) updates in place. A new
    // diagram gets a fresh file that still ends with the configured suffix, so
    // "new fishbone" never silently overwrites the previous document.
    const path = normalizePath(
      targetPath ?? this.availablePath(this.defaultPath(data)),
    );
    const content = this.serialize(data);
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, content);
      return existing;
    }
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder);
    }
    return this.app.vault.create(path, content);
  }

  /** Return `base` when free, otherwise prefix a timestamp before the file name. */
  private availablePath(base: string): string {
    if (!this.app.vault.getAbstractFileByPath(base)) return base;
    const mark = base.toLowerCase().endsWith(".md") ? base.slice(0, -3) : base;
    const slash = mark.lastIndexOf("/");
    const dir = slash >= 0 ? mark.slice(0, slash + 1) : "";
    const name = slash >= 0 ? mark.slice(slash + 1) : mark;
    const now = new Date();
    const pad = (value: number) => String(value).padStart(2, "0");
    const stamp =
      `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
      `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    let candidate = `${dir}${stamp}-${name}.md`;
    let attempt = 2;
    while (this.app.vault.getAbstractFileByPath(candidate)) {
      candidate = `${dir}${stamp}-${attempt}-${name}.md`;
      attempt += 1;
    }
    return candidate;
  }

  async load(file: TFile): Promise<StoredFishbone | null> {
    return this.parse(await this.app.vault.read(file));
  }

  serialize(data: FishboneData): string {
    normalizeLayout(data);
    const model = new LayoutEngine().compute(data);
    const meta = JSON.stringify({ request: data.meta.rules, data });
    const scene = layoutToExcalidraw(model, data.layout?.customElements ?? [], meta);
    const sceneJson = JSON.stringify(scene, null, 2);
    return [
      "---",
      "excalidraw-plugin: parsed",
      // Excalidraw skips its "open as drawing" default when this flag is set,
      // so double-clicking the file lands in Auto-Fishbone (via the .md view)
      // while "Open as Excalidraw" still works from its menu / our command.
      "excalidraw-open-md: true",
      "tags: [excalidraw]",
      "---",
      "",
      "==⚠ Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠==",
      "",
      "# Excalidraw Data",
      "",
      "## Text Elements",
      "%%",
      "## Drawing",
      DRAW_START,
      sceneJson,
      DRAW_END,
      "%%",
      "",
      `${META_PREFIX}${meta}${META_SUFFIX}`,
      "",
    ].join("\n");
  }

  parse(content: string): StoredFishbone | null {
    // Auto-Fishbone metadata is authoritative for structure, edits and axes.
    // A scene without this segment is a plain Excalidraw drawing: let the
    // Excalidraw plugin open it rather than rendering an empty fishbone view.
    const start = content.indexOf(META_PREFIX);
    if (start !== -1) {
      const end = content.indexOf(META_SUFFIX, start + META_PREFIX.length);
      if (end !== -1) {
        const stored = this.decodeMeta(content.slice(start + META_PREFIX.length, end));
        if (stored) return stored;
      }
    }
    // Legacy Canvas-JSON files embedded the comment inside a JSON string, so
    // newlines/quotes were escaped (\n, \"). Find the marker loosely instead.
    const marker = "AUTO-FISHBONE:META";
    const loose = content.indexOf(marker);
    if (loose !== -1) {
      const from = loose + marker.length;
      const end = content.indexOf("-->", from);
      if (end !== -1) return this.decodeMeta(content.slice(from, end));
    }
    // The Excalidraw plugin rewrites the file and drops everything outside its
    // own sections. Recover the structure from the heading element's customData
    // when the scene is still stored as plain JSON.
    const scene = this.parseScene(content);
    const embedded = scene?.elements.find(
      (el) => typeof el.customData?.obFishbone === "string",
    )?.customData?.obFishbone;
    if (typeof embedded === "string") return this.decodeMeta(embedded);
    return null;
  }

  private decodeMeta(raw: string): StoredFishbone | null {
    // Undo one level of JSON-string escaping for legacy files.
    const unescape = (value: string) =>
      value.replace(/\\(["\\/nrt])/g, (_match, ch: string) => {
        if (ch === "n") return "\n";
        if (ch === "r") return "\r";
        if (ch === "t") return "\t";
        return ch;
      });
    for (const candidate of [raw, unescape(raw)]) {
      try {
        const stored = JSON.parse(candidate.trim()) as StoredFishbone;
        if (stored?.data?.meta && stored?.request) return stored;
      } catch {
        /* try the next decoding */
      }
    }
    return null;
  }

  /** Extract the Excalidraw scene from a Markdown file or a raw .excalidraw JSON. */
  parseScene(content: string): ExcalidrawScene | null {
    const jsonStart = content.indexOf(DRAW_START);
    if (jsonStart !== -1) {
      const from = jsonStart + DRAW_START.length;
      const jsonEnd = content.indexOf(DRAW_END, from);
      if (jsonEnd !== -1) {
        try {
          return coerceScene(JSON.parse(content.slice(from, jsonEnd).trim()));
        } catch {
          return null;
        }
      }
    }
    try {
      return coerceScene(JSON.parse(content));
    } catch {
      return null;
    }
  }

  /** True when a file looks like an Auto-Fishbone / Excalidraw diagram. */
  looksLikeFishbone(content: string): boolean {
    return (
      content.includes("excalidraw-plugin: parsed") ||
      content.includes(META_PREFIX) ||
      content.includes("AUTO-FISHBONE:META") ||
      this.parseScene(content) !== null
    );
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}
