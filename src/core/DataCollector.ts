import { App, TFile } from "obsidian";
import type { FilterCondition } from "../model/types";
import { baseMatches, parseBase } from "./BaseQuery";

/** Collects TFile[] for each individual filter condition. */
export class DataCollector {
  constructor(private app: App) {}

  async collect(condition: FilterCondition): Promise<TFile[]> {
    const expression = condition.expression.trim();
    if (!expression) return [];

    switch (condition.kind) {
      case "folder":
        return this.app.vault
          .getFiles()
          .filter((file) => file.path === expression || file.path.startsWith(expression + "/"));

      case "file-extension": {
        const extensions = expression
          .split(/[,，\s]+/)
          .map((ext) => ext.trim().toLowerCase())
          .filter(Boolean)
          .map((ext) => (ext.startsWith(".") ? ext : `.${ext}`));
        if (extensions.length === 0) return [];
        return this.app.vault
          .getFiles()
          .filter((file) => extensions.some((ext) => file.path.toLowerCase().endsWith(ext)));
      }

      case "path": {
        const regex = this.regexFromExpression(expression);
        if (regex) return this.app.vault.getFiles().filter((file) => regex.test(file.path));
        const needle = expression.toLowerCase();
        return this.app.vault
          .getFiles()
          .filter((file) => file.path.toLowerCase().includes(needle));
      }

      case "note-property":
        return this.app.vault.getFiles().filter((file) => this.propertyMatches(file, expression));

      case "filename-regex": {
        let regex: RegExp;
        try {
          regex = new RegExp(expression);
        } catch {
          return [];
        }
        return this.app.vault.getFiles().filter((file) => regex.test(file.basename));
      }

      case "tag":
        return this.app.vault.getFiles().filter((file) => this.tagMatches(file, expression));

      case "text-search": {
        const needle = expression.toLowerCase();
        const files: TFile[] = [];
        for (const file of this.app.vault.getMarkdownFiles()) {
          try {
            const content = (await this.app.vault.cachedRead(file)).toLowerCase();
            if (content.includes(needle)) files.push(file);
          } catch {
            /* skip unreadable files */
          }
        }
        return files;
      }

      case "manual": {
        let paths: string[] = [];
        try {
          const parsed: unknown = JSON.parse(expression);
          paths = Array.isArray(parsed) ? parsed.map((item: unknown) => String(item)) : [];
        } catch {
          paths = expression.split(/[,，\n]/).map((p) => p.trim()).filter(Boolean);
        }
        return paths
          .map((path) => this.app.vault.getAbstractFileByPath(path))
          .filter((item): item is TFile => item instanceof TFile);
      }

      case "bases":
        return this.collectFromBase(expression);

      default:
        return [];
    }
  }

  /** `/regex/flags` in an expression becomes a reusable RegExp. */
  private regexFromExpression(expression: string): RegExp | null {
    const match = /^\/(.*)\/([gimsuy]*)$/.exec(expression.trim());
    if (!match) return null;
    try {
      // `g` would make repeated .test() calls stateful; drop it here.
      return new RegExp(match[1], match[2].replace(/g/g, ""));
    } catch {
      return null;
    }
  }

  /**
   * `key: value` / `key=value` matches a frontmatter property. A bare `key`
   * only checks existence; `/regex/` values match the stringified property.
   */
  private propertyMatches(file: TFile, expression: string): boolean {
    const parsed = /^([^:=]+?)\s*[:=]\s*(.*)$/.exec(expression.trim());
    const key = (parsed?.[1] ?? expression).trim();
    if (!key) return false;
    const raw = this.frontmatterValue(file, key);
    if (raw === undefined || raw === null) return false;
    const expected = (parsed?.[2] ?? "").trim();
    if (!expected) return true;

    const values = Array.isArray(raw) ? raw : [raw];
    const regex = this.regexFromExpression(expected);
    return values.some((value) => {
      const text =
        value !== null && typeof value === "object" ? JSON.stringify(value) : String(value);
      if (regex) {
        regex.lastIndex = 0;
        return regex.test(text);
      }
      const needle = expected.toLowerCase();
      const haystack = text.toLowerCase();
      return haystack === needle || haystack.includes(needle);
    });
  }

  private frontmatterValue(file: TFile, key: string): unknown {
    const frontmatter = this.app.metadataCache?.getFileCache?.(file)?.frontmatter;
    if (!frontmatter) return undefined;
    let current: unknown = frontmatter;
    for (const part of key.split(".")) {
      if (!current || typeof current !== "object") return undefined;
      current = (current as Record<string, unknown>)[part];
    }
    return current;
  }

  private tagMatches(file: TFile, expression: string): boolean {
    const cache = this.app.metadataCache.getFileCache(file);
    const frontmatterTags: unknown = cache?.frontmatter?.tags;
    const inlineTags = (cache?.tags ?? []).map((entry) => entry.tag);
    const frontmatter: string[] = Array.isArray(frontmatterTags)
      ? frontmatterTags.map(String)
      : typeof frontmatterTags === "string"
        ? frontmatterTags.split(/[\s,，]+/)
        : [];
    const all = [...frontmatter, ...inlineTags].map((tag) =>
      tag.startsWith("#") ? tag : `#${tag}`,
    );
    const needle = expression.startsWith("#") ? expression : `#${expression}`;
    return all.some((tag) => tag === needle || tag.startsWith(`${needle}/`));
  }

  /**
   * Evaluate a `.base` file locally. Supports the filters Obsidian Bases puts
   * under `views[].filters` (e.g. `file.ext == "md"`), not just the older
   * `file.inFolder()` / `file.hasTag()` forms. A base without filters shows all
   * files, exactly like the Bases table view does.
   */
  private async collectFromBase(expression: string): Promise<TFile[]> {
    const path = expression.endsWith(".base") ? expression : `${expression}.base`;
    const abstract = this.app.vault.getAbstractFileByPath(path);
    if (!(abstract instanceof TFile)) return [];

    let text = "";
    try {
      text = await this.app.vault.cachedRead(abstract);
    } catch {
      return [];
    }
    const parsed = parseBase(text);
    return this.app.vault.getFiles().filter((file) => baseMatches(this.app, file, parsed));
  }
}
