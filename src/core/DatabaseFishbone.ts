import { App, TFile } from "obsidian";
import {
  DEFAULT_THEMES,
  createDefaultGroup,
  createDefaultRequest,
  emptyLayout,
  uid,
  type Bone,
  type FishboneData,
  type Item,
  type PluginSettings,
} from "../model/types";
import { DataCollector } from "./DataCollector";
import {
  BASE_CORE_COLUMNS,
  filterPropertyNames,
  isBaseFile,
  parseBase,
} from "./BaseQuery";

/** Options chosen in the database fishbone dialog. */
export interface DatabaseFishboneOptions {
  /** Frontmatter key (or Markdown table column) used to split big bones. */
  groupProperty: string;
  /** Column used as the card title; defaults to basename / first column. */
  titleProperty?: string;
  /** Column used for the absolute time ordering; defaults to date/created. */
  timeProperty?: string;
  maxGroups?: number;
  maxRowsPerGroup?: number;
}

interface DatabaseRow {
  values: Record<string, unknown>;
  sourceNoteId: string;
  timeHint?: string;
}

/**
 * Reads an Obsidian `.base` view (or a Markdown table) and turns one column /
 * frontmatter property into one big bone each. Everything stays local: `.base`
 * filters are evaluated against vault files, no Dataview / network required.
 */
export class DatabaseFishbone {
  constructor(private app: App) {}

  /** Candidate property names offered by the modal. */
  async columns(file: TFile, content: string): Promise<string[]> {
    if (isBaseFile(file)) {
      const parsed = parseBase(content);
      const keys = new Set<string>([
        ...BASE_CORE_COLUMNS,
        ...parsed.properties,
        ...filterPropertyNames(parsed),
      ]);
      const files = await this.baseFiles(file.path);
      for (const source of files.slice(0, 200)) {
        const frontmatter = this.app.metadataCache?.getFileCache?.(source)?.frontmatter;
        if (frontmatter && typeof frontmatter === "object") {
          for (const key of Object.keys(frontmatter)) keys.add(key);
        }
      }
      return Array.from(keys).sort();
    }
    if (isBaseFile(file.path)) {
      // A `.base` file whose TFile metadata has not caught up yet.
      return [...BASE_CORE_COLUMNS, ...parseBase(content).properties];
    }
    const table = parseMarkdownTable(content);
    return table.headers;
  }

  async parse(
    file: TFile,
    content: string,
    options: DatabaseFishboneOptions,
    settings: PluginSettings,
  ): Promise<FishboneData> {
    const groupProperty = options.groupProperty.trim();
    if (!groupProperty) throw new Error("请选择用于分大刺的属性 / 列");
    const titleProperty = options.titleProperty?.trim() || "";
    const timeProperty = options.timeProperty?.trim() || "date";
    const maxGroups = Math.max(1, options.maxGroups ?? settings.singleDocMaxSections ?? 12);
    const maxRows = Math.max(1, options.maxRowsPerGroup ?? settings.singleDocMaxBlocks ?? 20);

    const rows = isBaseFile(file) || isBaseFile(file.path)
      ? await this.rowsFromBase(file.path, timeProperty)
      : rowsFromTable(file.path, content, timeProperty);
    if (rows.length === 0) throw new Error("数据库没有可读取的记录");

    const buckets = new Map<string, DatabaseRow[]>();
    for (const row of rows) {
      const key = formatValue(row.values[groupProperty]) || "（空值）";
      const bucket = buckets.get(key) ?? [];
      if (bucket.length < maxRows) bucket.push(row);
      buckets.set(key, bucket);
    }
    const groups = Array.from(buckets.entries())
      .map(([value, entries]) => ({ value, entries, time: groupTime(entries, timeProperty) }))
      .sort((a, b) => a.time - b.time || a.value.localeCompare(b.value))
      .slice(0, maxGroups);

    const request = createDefaultRequest(file.basename, settings);
    request.subAxes = groups.map((group, index) => ({
      ...createDefaultGroup(group.value, index),
      theme: DEFAULT_THEMES[index % DEFAULT_THEMES.length] ?? null,
      conditions: [
        {
          id: uid("cond"),
          kind: "note-property",
          expression: `${groupProperty}: ${group.value}`,
        },
      ],
    }));

    const bones: Bone[] = groups.map((group, index) => {
      const items: Item[] = group.entries
        .slice()
        .sort((a, b) => timeValue(readTime(a, timeProperty)) - timeValue(readTime(b, timeProperty)))
        .map((row, rowIndex) => ({
          id: `db-${index}-${rowIndex}`,
          label:
            formatValue(titleProperty ? row.values[titleProperty] : row.values["basename"]) ||
            formatValue(row.values["path"]) ||
            `记录 ${rowIndex + 1}`,
          text: "",
          time: normalizeTime(readTime(row, timeProperty)),
          sourceNoteId: row.sourceNoteId,
        }));
      const time = group.entries.map((row) => normalizeTime(readTime(row, timeProperty))).filter(Boolean);
      const anchorId = `db-time-${index}`;
      return {
        id: `db-bone-${index}`,
        axisId: `db-axis-${index}`,
        axisName: group.value,
        filterSummary: `${groupProperty}: ${group.value}`,
        timeAnchor: anchorId,
        side: index % 2 === 0 ? "up" : "down",
        title: group.value,
        theme: DEFAULT_THEMES[index % DEFAULT_THEMES.length] ?? DEFAULT_THEMES[0],
        items,
      };
    });

    const data: FishboneData = {
      meta: {
        topic: file.basename,
        generatedAt: new Date().toISOString(),
        sourceNoteCount: rows.length,
        shape: settings.shape,
        rules: request,
      },
      timeline: groups.map((group, index) => ({
        id: `db-time-${index}`,
        time: Number.isFinite(group.time)
          ? new Date(group.time).toISOString().slice(0, 10)
          : "",
        sortKey: group.time,
        boneIds: [`db-bone-${index}`],
      })),
      bones,
      relations: [],
      layout: emptyLayout(),
    };
    return data;
  }

  private async baseFiles(path: string): Promise<TFile[]> {
    return new DataCollector(this.app).collect({
      id: uid("db-base"),
      kind: "bases",
      expression: path,
    });
  }

  private async rowsFromBase(path: string, timeProperty: string): Promise<DatabaseRow[]> {
    const files = await this.baseFiles(path);
    return files.map((file) => {
      const cache = this.app.metadataCache?.getFileCache?.(file);
      const frontmatter: Record<string, unknown> = cache?.frontmatter ?? {};
      const rawTags: unknown = frontmatter.tags;
      const tags = [
        ...(Array.isArray(rawTags)
          ? rawTags.map(String)
          : typeof rawTags === "string"
            ? rawTags.split(/[\s,，]+/)
            : []),
        ...(cache?.tags ?? []).map((entry) => entry.tag),
      ].map((tag) => (String(tag).startsWith("#") ? String(tag) : `#${tag}`));
      const values: Record<string, unknown> = {
        ...frontmatter,
        "file.name": file.basename,
        "file.basename": file.basename,
        "file.path": file.path,
        "file.tags": tags.join(", "),
        "file.ctime": file.stat?.ctime,
        "file.mtime": file.stat?.mtime,
        path: file.path,
        basename: file.basename,
        name: file.basename,
        tags: tags.join(", "),
        名称: file.basename,
        路径: file.path,
        标签: tags.join(", "),
      };
      const time = values[timeProperty] ?? values["file.ctime"] ?? file.stat?.ctime;
      return {
        values,
        sourceNoteId: file.path,
        timeHint: normalizeTime(time),
      };
    });
  }
}

function readTime(row: DatabaseRow, property: string): unknown {
  return row.values[property] ?? row.timeHint;
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map(formatValue).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value).trim();
}

function timeValue(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.POSITIVE_INFINITY;
  const text = formatValue(value);
  if (!text) return Number.POSITIVE_INFINITY;
  const match = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(text);
  if (match) {
    return Date.UTC(Number(match[1]), Number(match[2] ?? 1) - 1, Number(match[3] ?? 1));
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
}

function normalizeTime(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString().slice(0, 10);
  }
  const text = formatValue(value);
  if (!text) return "";
  const match = /^\d{4}-\d{2}-\d{2}/.exec(text);
  return match ? match[0] : text.slice(0, 24);
}

function groupTime(rows: DatabaseRow[], property: string): number {
  const times = rows.map((row) => timeValue(readTime(row, property))).filter(Number.isFinite);
  return times.length ? Math.min(...times) : Number.POSITIVE_INFINITY;
}

export function parseMarkdownTable(content: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
  const lines = content.replace(/\r/g, "").split("\n");
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*\|/.test(lines[i]) && /\|\s*$/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start < 0) return { headers: [], rows: [] };
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((cell) => cell.trim());
  const headers = cells(lines[start]);
  const rows: Array<Record<string, string>> = [];
  for (let i = start + 2; i < lines.length; i += 1) {
    if (!/^\s*\|/.test(lines[i])) break;
    const values = cells(lines[i]);
    const row: Record<string, string> = {};
    headers.forEach((header, index) => (row[header] = values[index] ?? ""));
    rows.push(row);
  }
  return { headers, rows };
}

function rowsFromTable(
  sourcePath: string,
  content: string,
  timeProperty: string,
): DatabaseRow[] {
  const { headers, rows } = parseMarkdownTable(content);
  if (headers.length === 0) return [];
  const lowerHeaders = new Map(headers.map((header) => [header.toLowerCase(), header]));
  const linkColumn = lowerHeaders.get("file") ?? lowerHeaders.get("path") ?? headers[0];
  const timeColumn = lowerHeaders.get(timeProperty.toLowerCase());
  return rows.map((row, index) => {
    const values: Record<string, unknown> = { ...row };
    if (!values["basename"]) {
      values["basename"] = row[linkColumn] || `记录 ${index + 1}`;
    }
    const sourceNoteId = /\.md$/i.test(String(row[linkColumn] ?? ""))
      ? String(row[linkColumn])
      : sourcePath;
    return {
      values,
      sourceNoteId,
      timeHint: timeColumn ? row[timeColumn] : "",
    };
  });
}
