import type {
  CustomElement,
  IconShape,
  LibraryItemSpec,
} from "../model/types";
import { uid } from "../model/types";
import { base, type ExcalidrawElement } from "./ExcalidrawElements";

/**
 * .excalidrawlib support.
 *
 * A library file is a JSON object `{ type:"excalidrawlib", version:2,
 * libraryItems:[ { id, name, status, created, elements:[ExcalidrawElement] } ] }`.
 * Older libraries are a bare array of items, and a scene / single item can also
 * be pasted. This module converts between Excalidraw elements and the plugin's
 * editable `CustomElement` shapes so an imported item can be inserted onto the
 * fishbone canvas, edited like any other shape, and exported back as a library.
 */

export interface ImportedLibrary {
  name: string;
  items: LibraryItemSpec[];
}

const SUPPORTED = new Set(["rectangle", "ellipse", "diamond", "line", "arrow", "text", "image"]);
const MAX_ITEMS = 300;
const MAX_ELEMENTS_PER_ITEM = 600;

type RawElement = {
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  w?: number;
  h?: number;
  text?: string;
  strokeColor?: string;
  color?: string;
  backgroundColor?: string;
  fill?: string;
  strokeWidth?: number;
  strokeStyle?: string;
  opacity?: number;
  fontSize?: number;
  points?: number[][];
  containerId?: string | null;
  fileId?: string;
  customData?: { obFishboneImageId?: string } | null;
};

const num = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

function normalizeStrokeStyle(value: unknown): IconShape["strokeStyle"] | undefined {
  return value === "dashed" || value === "dotted" || value === "solid" ? value : undefined;
}

/** Convert raw Excalidraw elements into relative, editable shapes. */
export function elementsToShapes(elements: unknown[]): IconShape[] {
  const raws = elements.filter(
    (entry): entry is RawElement => Boolean(entry) && typeof entry === "object" && SUPPORTED.has(String((entry as RawElement).type)),
  );
  if (!raws.length) return [];
  let minX = Infinity;
  let minY = Infinity;
  for (const raw of raws) {
    minX = Math.min(minX, num(raw.x));
    minY = Math.min(minY, num(raw.y));
  }
  if (!Number.isFinite(minX)) minX = 0;
  if (!Number.isFinite(minY)) minY = 0;

  const shapes: IconShape[] = [];
  for (const raw of raws.slice(0, MAX_ELEMENTS_PER_ITEM)) {
    const type = raw.type as IconShape["type"];
    const x = num(raw.x) - minX;
    const y = num(raw.y) - minY;
    const w = num(raw.w, num(raw.width, 40));
    const h = num(raw.h, num(raw.height, 24));
    const fillValue = raw.fill ?? raw.backgroundColor;
    const fill = fillValue && fillValue !== "transparent" ? fillValue : undefined;
    const stroke = raw.color ?? raw.strokeColor;
    const isConnector = type === "line" || type === "arrow";
    const points =
      isConnector && Array.isArray(raw.points)
        ? raw.points
            .filter((point): point is number[] => Array.isArray(point))
            .map((point) => [num(point[0]), num(point[1])])
        : undefined;
    shapes.push({
      type,
      x,
      y,
      w,
      h,
      text: typeof raw.text === "string" ? raw.text : undefined,
      color: typeof stroke === "string" ? stroke : undefined,
      fill,
      points: points && points.length >= 2 ? points : undefined,
      strokeWidth: num(raw.strokeWidth, 2) || 2,
      strokeStyle: normalizeStrokeStyle(raw.strokeStyle),
      opacity: typeof raw.opacity === "number" ? Math.max(10, Math.min(100, raw.opacity)) : undefined,
      fontSize: typeof raw.fontSize === "number" ? raw.fontSize : undefined,
      imageId:
        type === "image"
          ? raw.customData?.obFishboneImageId ?? raw.fileId ?? undefined
          : undefined,
    });
  }
  return shapes;
}

function itemFromRecord(name: string, elements: unknown[]): LibraryItemSpec | null {
  const shapes = elementsToShapes(elements);
  return shapes.length ? { name: name || "未命名素材", elements: shapes } : null;
}

/**
 * Parse any of the accepted library shapes:
 *  - `.excalidrawlib` v2 object with `libraryItems`
 *  - legacy bare array of items
 *  - a single `{name, elements}` item
 *  - an Excalidraw scene (`{type:"excalidraw", elements}`)
 */
export function parseExcalidrawLibrary(text: string, fallbackName = "导入素材库"): ImportedLibrary {
  const data = JSON.parse(text) as unknown;
  const items: LibraryItemSpec[] = [];
  let name = fallbackName;

  const push = (entry: unknown) => {
    if (!entry || typeof entry !== "object") return;
    const record = entry as {
      name?: string;
      elements?: unknown[];
      libraryItems?: unknown[];
      type?: string;
    };
    if (Array.isArray(record.elements) && record.elements.length) {
      const parsed = itemFromRecord(record.name ?? `素材 ${items.length + 1}`, record.elements);
      if (parsed) items.push(parsed);
      return;
    }
    if (Array.isArray(record.libraryItems)) {
      for (const nested of record.libraryItems) push(nested);
    }
  };

  const root = data as { type?: string; name?: string; libraryItems?: unknown[]; elements?: unknown[] } | null;
  if (Array.isArray(data)) {
    for (const entry of data.slice(0, MAX_ITEMS)) push(entry);
  } else if (root?.type === "excalidrawlib" && Array.isArray(root.libraryItems)) {
    if (typeof root.name === "string" && root.name.trim()) name = root.name.trim();
    for (const entry of root.libraryItems.slice(0, MAX_ITEMS)) push(entry);
  } else if (root && Array.isArray(root.elements)) {
    const parsed = itemFromRecord(root.name ?? "场景素材", root.elements);
    if (parsed) items.push(parsed);
  } else {
    push(data);
  }

  if (!items.length) throw new Error("库中没有可用的图元（仅支持矩形/椭圆/菱形/线/箭头/文字/图片）");
  return { name, items };
}

/** Insert one library item at a world position; all its shapes move as a group. */
export function libraryItemToCustom(
  spec: LibraryItemSpec,
  at: { x: number; y: number },
): CustomElement[] {
  const groupId = uid("grp");
  return spec.elements.map((shape, index) => ({
    id: uid("lib"),
    type: shape.type,
    x: Math.round(at.x + shape.x),
    y: Math.round(at.y + shape.y),
    w: Math.max(shape.type === "line" || shape.type === "arrow" ? 2 : 12, Math.round(shape.w)),
    h: Math.max(shape.type === "line" || shape.type === "arrow" ? 0 : 12, Math.round(shape.h)),
    text: shape.text,
    color: shape.color,
    fill: shape.fill,
    points: shape.type === "line" || shape.type === "arrow" ? shape.points : undefined,
    strokeWidth: shape.strokeWidth,
    strokeStyle: shape.strokeStyle,
    opacity: shape.opacity,
    fontSize: shape.fontSize,
    imageId: shape.imageId,
    groupId,
    name: `${spec.name}${spec.elements.length > 1 ? ` #${index + 1}` : ""}`,
  }));
}

/** Convert selected canvas elements into one library item (relative coords). */
export function customElementsToLibraryItem(name: string, elements: CustomElement[]): LibraryItemSpec | null {
  const usable = elements.filter(
    (el): el is CustomElement & { type: Exclude<CustomElement["type"], "icon"> } => el.type !== "icon",
  );
  if (!usable.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  for (const el of usable) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
  }
  const shapes: IconShape[] = usable.map((el) => ({
    type: el.type,
    x: Math.round(el.x - minX),
    y: Math.round(el.y - minY),
    w: Math.round(el.w),
    h: Math.round(el.h),
    text: el.text,
    color: el.color,
    fill: el.fill && el.fill !== "transparent" ? el.fill : undefined,
    points: el.type === "line" || el.type === "arrow" ? el.points : undefined,
    strokeWidth: el.strokeWidth,
    strokeStyle: el.strokeStyle,
    opacity: el.opacity,
    fontSize: el.fontSize,
    imageId: el.imageId,
  }));
  return { name, elements: shapes };
}

function shapeToExcalidraw(shape: IconShape): ExcalidrawElement {
  const isText = shape.type === "text";
  const el = base(isText ? "text" : shape.type, shape.x, shape.y, shape.w, shape.h);
  el.strokeColor = shape.color ?? "#1e1e1e";
  el.strokeWidth = shape.strokeWidth ?? 2;
  el.strokeStyle = shape.strokeStyle ?? "solid";
  el.opacity = shape.opacity ?? 100;
  if (shape.fill) {
    el.backgroundColor = shape.fill;
    el.fillStyle = "solid";
  }
  if (shape.type === "image") {
    el.fileId = shape.imageId;
    el.status = "saved";
    el.customData = { obFishboneImageId: shape.imageId };
  } else if (isText) {
    el.text = shape.text ?? "";
    el.originalText = el.text;
    el.fontSize = shape.fontSize ?? 18;
    el.fontFamily = 5;
    el.textAlign = "left";
    el.verticalAlign = "middle";
    el.containerId = null;
    el.autoResize = true;
    el.lineHeight = 1.25;
  } else if (shape.type === "line" || shape.type === "arrow") {
    el.points = shape.points && shape.points.length >= 2
      ? shape.points
      : [[0, 0], [shape.w, shape.h]];
    el.roughness = 0;
    el.startArrowhead = null;
    el.endArrowhead = shape.type === "arrow" ? "arrow" : null;
  } else {
    el.roundness = shape.type === "rectangle" ? { type: 3 } : null;
  }
  return el;
}

/** Serialize library items into a standard `.excalidrawlib` file. */
export function serializeLibrary(items: LibraryItemSpec[], name = "Auto-Fishbone 素材库"): string {
  const source = "https://github.com/ob-fishbone/obsidian-auto-fishbone";
  return JSON.stringify(
    {
      type: "excalidrawlib",
      version: 2,
      source,
      name,
      libraryItems: items.map((item) => ({
        id: uid("lib-item"),
        name: item.name,
        status: "published",
        created: Date.now(),
        elements: item.elements.map(shapeToExcalidraw),
      })),
    },
    null,
    2,
  );
}
