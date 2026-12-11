import type { CustomElement, LayoutLine, LayoutModel, LayoutNode, LineStyle } from "../model/types";
import { HEADING_LOGOS, logoByFileId, resolveLabelRect } from "../render/Logos";

/** Minimal Excalidraw element shape. Extra fields are omitted so restore() fills defaults. */
export interface ExcalidrawElement {
  id: string;
  type: "rectangle" | "ellipse" | "diamond" | "arrow" | "line" | "text" | "image";
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: "solid" | "hachure" | "cross-hatch";
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  roughness: number;
  opacity: number;
  groupIds: string[];
  roundness: { type: 3 } | null;
  seed: number;
  version: number;
  isDeleted: boolean;
  boundElements: Array<{ id: string; type: "text" | "arrow" }> | null;
  updated: number;
  link: string | null;
  locked: boolean;
  /** Image elements only; the binary lives in `scene.files[fileId]`. */
  fileId?: string;
  status?: "saved" | "loading" | "error";
  /** Extra data preserved by Excalidraw. Auto-Fishbone stores a META copy here. */
  customData?: Record<string, unknown>;
  // text-only
  text?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: "left" | "center" | "right";
  verticalAlign?: "top" | "middle" | "bottom";
  containerId?: string | null;
  originalText?: string;
  autoResize?: boolean;
  lineHeight?: number;
  // arrow / line only
  points?: number[][];
  lastCommittedPoint?: null;
  startBinding?: null;
  endBinding?: null;
  startArrowhead?: string | null;
  endArrowhead?: string | null;
}

export interface ExcalidrawScene {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: ExcalidrawElement[];
  appState: {
    gridSize: number | null;
    viewBackgroundColor: string;
    scrollX?: number;
    scrollY?: number;
    zoom?: { value: number };
  };
  files: Record<string, unknown>;
}

const SOURCE = "https://github.com/ob-fishbone/obsidian-auto-fishbone";
let seedCounter = 0;

function seed(): number {
  seedCounter += 1;
  return 100000 + ((Date.now() + seedCounter * 7919) % 899999999);
}

export function base(type: ExcalidrawElement["type"], x: number, y: number, w: number, h: number): ExcalidrawElement {
  return {
    id: `el-${seed()}`,
    type,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(w),
    height: Math.round(h),
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 1,
    opacity: 100,
    groupIds: [],
    roundness: null,
    seed: seed(),
    version: 1,
    isDeleted: false,
    boundElements: null,
    updated: 1,
    link: null,
    locked: false,
  };
}

/** Chinese-aware width estimate for a single line of text. */
function textWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) width += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? fontSize : fontSize * 0.55;
  return Math.ceil(width);
}

/**
 * Excalidraw stores fonts as a small numeric enum. CSS font strings from the
 * inspector are mapped to the closest built-in family; unknown CJK stacks fall
 * back to the sans-serif slot so the name remains readable in Excalidraw.
 */
function excalidrawFontFamily(family?: string): number {
  if (!family) return 5;
  if (/excalifont|virgil/i.test(family)) return 5;
  if (/cascadia|mono|consolas|code/i.test(family)) return 3;
  if (/arial|helvetica|sans|yahei|黑体|微软雅黑/i.test(family)) return 2;
  return 1;
}

function textElement(
  text: string,
  x: number,
  y: number,
  fontSize: number,
  color: string,
  center: boolean,
  fontFamily?: string,
): ExcalidrawElement {
  const el = base("text", x, y, Math.max(20, textWidth(text, fontSize)), Math.ceil(fontSize * 1.25));
  el.text = text;
  el.originalText = text;
  el.fontSize = fontSize;
  el.fontFamily = excalidrawFontFamily(fontFamily);
  el.textAlign = center ? "center" : "left";
  el.verticalAlign = "middle";
  el.containerId = null;
  el.autoResize = true;
  el.lineHeight = 1.25;
  el.strokeColor = color;
  return el;
}

function shapeForNode(node: LayoutNode): ExcalidrawElement {
  const theme = node.theme;
  const isHead = node.kind === "heading" || node.id === "heading";
  const shape = node.kind === "timeline" ? "ellipse" : "rectangle";
  const el = base(shape, node.x, node.y, node.w, node.h);
  el.roundness = node.kind === "item" || isHead ? { type: 3 } : null;
  if (theme) {
    el.backgroundColor = theme.bg;
    el.strokeColor = theme.border;
  } else {
    el.backgroundColor = isHead ? "#dbe4ff" : "#fff3bf";
    el.strokeColor = "#1e40af";
  }
  el.fillStyle = "solid";
  el.strokeWidth = node.kind === "item" ? 1 : 2;
  if (node.cardStyle?.strokeWidth) el.strokeWidth = node.cardStyle.strokeWidth;
  if (node.cardStyle?.opacity) el.opacity = node.cardStyle.opacity;
  return el;
}

function lineStyleToElement(line: LayoutLine): ExcalidrawElement {
  const { x1, y1, x2, y2, style } = line;
  const isArrow =
    style.kind === "evolution" ||
    style.kind === "cross-axis" ||
    (style.kind === "bone" && style.arrow === true);
  const el = base(isArrow ? "arrow" : "line", Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
  const ox = Math.min(x1, x2);
  const oy = Math.min(y1, y2);
  el.points = [
    [0, 0],
    [Math.round(x2 - x1), Math.round(y2 - y1)],
  ];
  el.x = Math.round(ox);
  el.y = Math.round(oy);
  el.strokeColor = (style as LineStyle & { color: string }).color ?? "#1e1e1e";
  el.strokeWidth = Math.max(1, Math.round(style.width));
  el.roughness = 0;
  if ("dash" in style && style.dash) {
    const first = String(style.dash).split(",")[0];
    el.strokeStyle = Number(first) >= 5 ? "dashed" : "dotted";
  }
  if (style.kind === "wikilink") el.strokeStyle = "dotted";
  if (isArrow) {
    el.startArrowhead = null;
    el.endArrowhead = "arrow";
  } else {
    el.startArrowhead = null;
    el.endArrowhead = null;
  }
  return el;
}

/**
 * Convert a deterministic layout model into a standards-compliant Excalidraw scene.
 * Node text is emitted as separate text elements bound to their shape via containerId.
 * When `meta` is given it is copied into the heading element's `customData`, so the
 * structure survives a round-trip through the Excalidraw plugin (which drops any
 * Markdown comments outside its own sections).
 */
export function layoutToExcalidraw(
  model: LayoutModel,
  custom: CustomElement[] = [],
  meta?: string,
): ExcalidrawScene {
  const elements: ExcalidrawElement[] = [];
  const files: Record<string, unknown> = {};

  // Lines first so they render below the cards (elements array is z-order).
  for (const line of model.lines) {
    elements.push(lineStyleToElement(line));
  }

  const idById = new Map<string, string>();
  for (const node of model.nodes) {
    if (node.kind === "anchor") continue;

    // Embedded artwork stands in for the old capsule heading in Excalidraw too.
    if (node.kind === "heading" && model.headingLogo) {
      const logo = HEADING_LOGOS[model.headingLogo];
      const image = base("image", node.x, node.y, node.w, node.h);
      image.fileId = logo.fileId;
      image.status = "saved";
      image.locked = true;
      if (meta) image.customData = { obFishbone: meta };
      elements.push(image);
      idById.set(node.id, image.id);
      files[logo.fileId] = {
        id: logo.fileId,
        mimeType: "image/svg+xml",
        dataURL: logo.dataUri,
        created: Date.now(),
        lastRetrieved: Date.now(),
      };
      if (node.label) {
        // Use the same adjustable label area as the DOM renderer so exports
        // match the on-screen result exactly.
        const labelRect = resolveLabelRect(logo.label, node.cardStyle?.labelRect);
        const box = {
          x: node.x + labelRect.x * node.w,
          y: node.y + labelRect.y * node.h,
          w: labelRect.w * node.w,
          h: labelRect.h * node.h,
        };
        // Same source of truth as the DOM renderer: cardStyles.heading drives
        // the name's colour, family and size, defaulting to white on the black
        // filled area of the embedded logo.
        const labelColor = node.cardStyle?.text ?? node.theme?.text ?? "#ffffff";
        const labelFont = node.cardStyle?.fontFamily;
        const labelSize = node.cardStyle?.fontSize ?? 16;
        // Shrink to fit the box: textWidth() is roughly linear in font size,
        // so cap the size at whatever keeps the longest line inside box.w.
        const lineCap = (text: string, size: number): number => {
          const w = textWidth(text, size);
          return w > box.w && w > 0 ? Math.max(6, Math.floor((size * box.w) / w)) : size;
        };
        const titleSize = lineCap(node.label, labelSize);
        const title = textElement(
          node.label,
          box.x,
          box.y + box.h * 0.12,
          titleSize,
          labelColor,
          true,
          labelFont,
        );
        title.width = Math.min(title.width, Math.max(40, box.w));
        elements.push(title);
        if (node.summary) {
          const subSize = lineCap(node.summary, Math.max(9, Math.round(titleSize * 0.62)));
          const summary = textElement(
            node.summary,
            box.x,
            box.y + box.h * 0.58,
            subSize,
            labelColor,
            true,
            labelFont,
          );
          summary.width = Math.min(summary.width, Math.max(40, box.w));
          elements.push(summary);
        }
      }
      continue;
    }

    const shape = shapeForNode(node);
    // A compact copy of the diagram data rides along with the heading element so
    // an Excalidraw save (which strips our Markdown comment) cannot lose it.
    if (meta && node.kind === "heading") shape.customData = { obFishbone: meta };
    elements.push(shape);
    idById.set(node.id, shape.id);

    if (!node.label) continue;
    const fontSize =
      node.cardStyle?.fontSize ??
      (node.kind === "heading" ? 18 : node.kind === "timeline" ? 12 : node.kind === "title" ? 16 : 15);
    const color = node.cardStyle?.text ?? node.theme?.text ?? "#1e1e1e";
    const fontFamily = node.cardStyle?.fontFamily;
    const text = textElement(node.label, node.x, node.y, fontSize, color, true, fontFamily);
    text.containerId = shape.id;
    elements.push(text);
    shape.boundElements = [{ id: text.id, type: "text" }];

    if (node.summary) {
      const summary = textElement(
        node.summary,
        node.x,
        node.y + node.h - 18,
        Math.max(9, Math.round(fontSize * 0.8)),
        color,
        false,
        fontFamily,
      );
      summary.containerId = shape.id;
      elements.push(summary);
      shape.boundElements?.push({ id: summary.id, type: "text" });
    }
  }

  // Append user-drawn free-form elements on top of the fishbone.
  for (const el of custom) {
    if (el.type === "icon") continue;
    if (el.type === "image") {
      const logo = logoByFileId(el.imageId);
      if (!logo) continue;
      const image = base("image", el.x, el.y, el.w, el.h);
      image.fileId = logo.fileId;
      image.status = "saved";
      if (el.name) image.customData = { obFishboneImageName: el.name };
      elements.push(image);
      files[logo.fileId] = {
        id: logo.fileId,
        mimeType: "image/svg+xml",
        dataURL: logo.dataUri,
        created: Date.now(),
        lastRetrieved: Date.now(),
      };
      continue;
    }
    const converted = base(el.type === "text" ? "text" : el.type, el.x, el.y, el.w, el.h);
    converted.strokeColor = el.color ?? "#1e1e1e";
    converted.strokeWidth = el.strokeWidth ?? 2;
    converted.strokeStyle = el.strokeStyle ?? "solid";
    converted.opacity = el.opacity ?? 100;
    if (el.fill && el.fill !== "transparent") {
      converted.backgroundColor = el.fill;
      converted.fillStyle = "solid";
    }
    if (el.type === "text") {
      converted.text = el.text ?? "文本";
      converted.originalText = converted.text;
      converted.fontSize = el.fontSize ?? 16;
      converted.fontFamily = excalidrawFontFamily(el.fontFamily);
      converted.textAlign = "left";
      converted.verticalAlign = "middle";
      converted.containerId = null;
      converted.autoResize = true;
      converted.lineHeight = 1.25;
    } else if (el.type === "arrow" || el.type === "line") {
      converted.points = el.points ?? [
        [0, 0],
        [el.w, el.h],
      ];
      converted.startArrowhead = null;
      converted.endArrowhead = el.type === "arrow" ? "arrow" : null;
    } else if (el.text) {
      const caption = textElement(
        el.text,
        el.x,
        el.y,
        15,
        el.color ?? "#1e1e1e",
        true,
        el.fontFamily,
      );
      elements.push(caption);
      converted.boundElements = [{ id: caption.id, type: "text" }];
    }
    elements.push(converted);
  }

  return {
    type: "excalidraw",
    version: 2,
    source: SOURCE,
    elements,
    appState: {
      gridSize: null,
      viewBackgroundColor: "#ffffff",
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
    },
    files,
  };
}

/** Validate that every element has the fields Excalidraw's restore() relies on. */
export function validateScene(scene: ExcalidrawScene): string[] {
  const errors: string[] = [];
  if (scene.type !== "excalidraw") errors.push("type must be 'excalidraw'");
  if (scene.version !== 2) errors.push("version must be 2");
  const ids = new Set<string>();
  for (const el of scene.elements) {
    if (!el.id) errors.push("element missing id");
    if (ids.has(el.id)) errors.push(`duplicate element id: ${el.id}`);
    ids.add(el.id);
    if (!["rectangle", "ellipse", "diamond", "arrow", "line", "text", "image"].includes(el.type)) {
      errors.push(`unsupported element type: ${el.type}`);
    }
    if (typeof el.seed !== "number" || el.seed <= 0) errors.push(`invalid seed on ${el.id}`);
    if (typeof el.version !== "number") errors.push(`invalid version on ${el.id}`);
    if (el.type === "text" && typeof el.text !== "string") errors.push(`text element without text: ${el.id}`);
    if (el.type === "image" && !el.fileId) errors.push(`image element without fileId: ${el.id}`);
    if ((el.type === "arrow" || el.type === "line") && !Array.isArray(el.points)) {
      errors.push(`connection without points: ${el.id}`);
    }
    if (!Number.isFinite(el.x) || !Number.isFinite(el.y) || !Number.isFinite(el.width) || !Number.isFinite(el.height)) {
      errors.push(`non-finite geometry on ${el.id}`);
    }
  }
  return errors;
}

/** Rebuild a Scene from a persisted JSON value, tolerating older / minimal scenes. */
export function coerceScene(value: unknown): ExcalidrawScene | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<ExcalidrawScene>;
  if (raw.type !== "excalidraw" || !Array.isArray(raw.elements)) return null;
  return {
    type: "excalidraw",
    version: 2,
    source: typeof raw.source === "string" ? raw.source : SOURCE,
    elements: raw.elements as ExcalidrawElement[],
    appState: {
      gridSize: null,
      viewBackgroundColor: "#ffffff",
      ...(raw.appState ?? {}),
    },
    files: raw.files ?? {},
  };
}
