import { App, TFile } from "obsidian";

/** Properties that always exist for a file in an Obsidian Base. */
export const BASE_CORE_COLUMNS = [
  "file.name",
  "file.path",
  "file.tags",
  "file.ctime",
  "file.mtime",
  "path",
  "basename",
  "tags",
  "名称",
  "路径",
  "标签",
];

/** TFile.extension is "base" (no dot), so test the whole path instead. */
export function isBaseFile(file: TFile | string): boolean {
  const path = typeof file === "string" ? file : file.path;
  return /\.base$/i.test(path);
}

export interface ParsedBase {
  filters: string[];
  combine: "and" | "or";
  properties: string[];
}

function unquote(text: string): string {
  const value = text.trim();
  if (value.length >= 2 && /^(['"]).*\1$/.test(value)) return value.slice(1, -1);
  return value;
}

function looksLikeFilter(expr: string): boolean {
  if (expr.length < 4) return false;
  if (/^(type|name|icon|filters|views|properties|display|displayName|sort)\s*:/i.test(expr)) {
    return false;
  }
  return /(file\.|==|!=|>=|<=|contains\(|startsWith\(|endsWith\(|hasTag\(|hasProperty\(|inFolder\()/i.test(
    expr,
  );
}

/**
 * Minimal reader for Obsidian `.base` YAML. We deliberately avoid a YAML
 * dependency: only the bits that drive a fishbone are needed — the property
 * list and the filter expressions (which may live under `filters:` or inside a
 * view's `filters:` block, as in the wild).
 */
export function parseBase(content: string): ParsedBase {
  const filters: string[] = [];
  const properties: string[] = [];
  let combine: "and" | "or" = "and";
  let logicalSeen = false;
  let inProperties = false;
  let propertiesIndent = -1;

  for (const raw of content.replace(/\r/g, "").split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;

    if (/^properties\s*:/i.test(trimmed)) {
      inProperties = true;
      propertiesIndent = indent;
      continue;
    }
    if (inProperties) {
      if (indent > propertiesIndent || trimmed.startsWith("- ")) {
        const match = /^(?:-\s*)?["']?([^"':#]+?)["']?\s*:/.exec(trimmed);
        const key = match?.[1]?.trim() ?? "";
        if (key && !/^(display|displayName|description|icon|width|sort|type|filter|formula)$/i.test(key)) {
          properties.push(key);
        }
        continue;
      }
      inProperties = false;
    }

    if (/^(and|or)\s*:/i.test(trimmed)) {
      if (!logicalSeen) {
        combine = /^or\s*:/i.test(trimmed) ? "or" : "and";
        logicalSeen = true;
      }
      continue;
    }

    let expr = trimmed.replace(/^-\s*/, "").trim();
    if (expr.startsWith('"') && expr.endsWith('"')) expr = expr.slice(1, -1).trim();
    else if (expr.startsWith("'") && expr.endsWith("'")) expr = expr.slice(1, -1).trim();
    if (looksLikeFilter(expr)) filters.push(expr);
  }

  return { filters, combine, properties };
}

/** Property names that appear in filter expressions (e.g. `status == "done"`). */
export function filterPropertyNames(parsed: ParsedBase): string[] {
  const keys = new Set<string>();
  for (const expr of parsed.filters) {
    for (const match of expr.matchAll(/([A-Za-z_][\w\-]*)\s*(?:==|!=|>=|<=|>|<|\))/g)) {
      const key = match[1];
      if (!/^(file|contains|Date|number|string|list|true|false)$/i.test(key)) keys.add(key);
    }
  }
  return Array.from(keys);
}

export function baseMatches(app: App, file: TFile, parsed: ParsedBase): boolean {
  if (parsed.filters.length === 0) return true;
  const results = parsed.filters.map((expr) => evaluateFilter(app, file, expr));
  return parsed.combine === "or" ? results.some(Boolean) : results.every(Boolean);
}

function frontmatterValue(app: App, file: TFile, key: string): unknown {
  let current: unknown = app.metadataCache?.getFileCache?.(file)?.frontmatter;
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function allTags(app: App, file: TFile): string[] {
  const cache = app.metadataCache?.getFileCache?.(file);
  const raw = cache?.frontmatter?.tags;
  const frontmatter = Array.isArray(raw)
    ? raw.map(String)
    : typeof raw === "string"
      ? raw.split(/[\s,，]+/)
      : [];
  const inline = (cache?.tags ?? []).map((entry) => String(entry.tag));
  return [...frontmatter, ...inline].map((tag) => (tag.startsWith("#") ? tag : `#${tag}`));
}

function stringOf(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map(stringOf).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function compare(left: unknown, op: string, right: string): boolean {
  if (op === "==" || op === "!=") {
    const equal = stringOf(left).toLowerCase() === unquote(right).toLowerCase();
    return op === "==" ? equal : !equal;
  }
  const a = typeof left === "number" ? left : Date.parse(stringOf(left));
  const b = Number(right) || Date.parse(unquote(right));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (op === ">=") return a >= b;
  if (op === "<=") return a <= b;
  if (op === ">") return a > b;
  if (op === "<") return a < b;
  return false;
}

/** Evaluate one Bases filter line. Unknown expressions never drop a file. */
function evaluateFilter(app: App, file: TFile, raw: string): boolean {
  let expr = raw.trim();
  let negate = false;
  if (expr.startsWith("!")) {
    negate = true;
    expr = expr.slice(1).trim();
  }
  if (expr.startsWith("(") && expr.endsWith(")")) expr = expr.slice(1, -1).trim();

  let result = true;
  let matched = false;

  // Only known function names: a generic `foo(...)` matcher would swallow
  // `file.path.startsWith(...)` before the method branch below can read it.
  const call = /^(?:file\.)?(inFolder|hasTag|hasProperty|contains)\(\s*(.+?)\s*\)$/i.exec(expr);
  if (call) {
    const fn = call[1].toLowerCase();
    const arg = unquote(call[2]);
    matched = true;
    if (fn === "file.infolder") result = file.path.startsWith(arg);
    else if (fn === "file.hastag") result = allTags(app, file).some((tag) => tag === arg || tag.startsWith(`${arg}/`));
    else if (fn === "file.hasproperty") result = frontmatterValue(app, file, arg) !== undefined;
    else if (fn === "contains") {
      const parts = call[2].split(",");
      const source = parts[0]?.trim() ?? "";
      const needle = unquote(parts[1] ?? "").toLowerCase();
      const value = /^file\./i.test(source)
        ? fileField(app, file, source)
        : frontmatterValue(app, file, source);
      result = stringify(value).toLowerCase().includes(needle.toLowerCase());
    } else result = true;
  }

  if (!matched) {
    const method = /^(file\.[a-z]+)\.(startsWith|endsWith|includes|contains)\((.+)\)$/i.exec(expr);
    if (method) {
      const target = fileField(app, file, method[1]);
      const needle = unquote(method[3]).toLowerCase();
      const text = String(target ?? "").toLowerCase();
      const how = method[2].toLowerCase();
      result =
        how === "startswith"
          ? text.startsWith(needle)
          : how === "endswith"
            ? text.endsWith(needle)
            : text.includes(needle);
      matched = true;
    }
  }

  if (!matched) {
    const comparison = /^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$/.exec(expr);
    if (comparison) {
      const leftRaw = comparison[1].trim();
      const op = comparison[2];
      const right = unquote(comparison[3]);
      const left = resolveField(app, file, leftRaw);
      const rightParsed = parseLiteral(right);
      if (op === "==" || op === "!=") {
        const equal = stringify(left).toLowerCase() === stringify(rightParsed).toLowerCase();
        result = op === "==" ? equal : !equal;
      } else {
        const a = numeric(left);
        const b = numeric(rightParsed);
        result =
          Number.isFinite(a) && Number.isFinite(b)
            ? op === ">"
              ? a > b
              : op === "<"
                ? a < b
                : op === ">="
                  ? a >= b
                  : a <= b
            : false;
      }
      matched = true;
    }
  }

  if (!matched) return true; // Unknown syntax: never silently drop records.
  return negate ? !result : result;
}

function parseLiteral(text: string): unknown {
  if (/^(true|false)$/i.test(text)) return /^true$/i.test(text);
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  return unquote(text);
}

function stringify(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map(stringify).join(",");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function numeric(value: unknown): number {
  if (typeof value === "number") return value;
  const text = stringify(value);
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed) && /\d{4}-\d{2}-\d{2}/.test(text)) return parsed;
  return Number(text);
}

function tagsOf(app: App, file: TFile): string[] {
  const cache = app.metadataCache?.getFileCache?.(file);
  const frontmatter = cache?.frontmatter?.tags;
  const fromFrontmatter = Array.isArray(frontmatter)
    ? frontmatter.map(String)
    : typeof frontmatter === "string"
      ? frontmatter.split(/[\s,，]+/)
      : [];
  const inline = (cache?.tags ?? []).map((entry) => entry.tag);
  return [...fromFrontmatter, ...inline].map((tag) => (tag.startsWith("#") ? tag : `#${tag}`));
}

function fileField(app: App, file: TFile, key: string): unknown {
  switch (key.toLowerCase()) {
    case "file.name":
    case "file.basename":
    case "name":
    case "basename":
      return file.basename;
    case "file.path":
    case "path":
      return file.path;
    case "file.ext":
    case "file.extension":
    case "extension":
      return file.extension;
    case "file.tags":
    case "tags":
      return tagsOf(app, file).join(", ");
    case "file.ctime":
      return file.stat?.ctime;
    case "file.mtime":
      return file.stat?.mtime;
    default:
      return undefined;
  }
}

function resolveField(app: App, file: TFile, expression: string): unknown {
  const key = unquote(expression).trim();
  const direct = fileField(app, file, key);
  if (direct !== undefined) return direct;
  const match = /^(?:file(?:\[\s*)?["']?\.?|file\[)?(["']?)([^"'\].]+)\1\]?$/.exec(key);
  const propertyKey = match?.[2] ?? key;
  const cache = app.metadataCache?.getFileCache?.(file)?.frontmatter;
  let current: unknown = cache;
  for (const part of propertyKey.split(".")) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}
