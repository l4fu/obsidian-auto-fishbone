import { App, TFile } from "obsidian";
import type { FishboneRequest } from "../model/types";

export interface TimeInfo {
  time: string;
  timeSource: "frontmatter.date" | "frontmatter.created" | "file.ctime";
  sortKey: number;
}

export class TimeExtractor {
  constructor(private app: App, private fields: string[]) {}

  extract(file: TFile, request: FishboneRequest): TimeInfo {
    const frontmatter =
      this.app.metadataCache.getFileCache(file)?.frontmatter ?? ({} as Record<string, unknown>);

    let raw: unknown = undefined;
    let source: TimeInfo["timeSource"] = "file.ctime";
    for (const field of this.fields) {
      if (frontmatter[field] !== undefined && frontmatter[field] !== null) {
        raw = frontmatter[field];
        source = field === "date" ? "frontmatter.date" : "frontmatter.created";
        break;
      }
    }
    if (raw === undefined) raw = file.stat.ctime;

    const date = this.parse(raw);
    return {
      time: this.format(date, request.options.timeFormat),
      timeSource: source,
      sortKey: date.getTime(),
    };
  }

  private parse(raw: unknown): Date {
    if (raw instanceof Date) return raw;
    if (typeof raw === "number") return new Date(raw);
    if (typeof raw === "string") {
      const normalized = raw.trim().replace(/\//g, "-");
      if (/^\d{4}$/.test(normalized)) return new Date(Number(normalized), 0, 1);
      const parsed = new Date(normalized);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return new Date();
  }

  private format(date: Date, format: FishboneRequest["options"]["timeFormat"]): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    if (format === "day") return `${year}-${month}-${day}`;
    if (format === "month") return `${year}-${month}`;
    return String(year);
  }
}
