import type { IconShape, IconSpec } from "../model/types";
import { base, type ExcalidrawElement } from "./ExcalidrawElements";

export interface LibraryItem {
  id: string;
  name: string;
  elements: ExcalidrawElement[];
  status: "published";
  created: number;
}

export interface ExcalidrawLibrary {
  type: "excalidrawlib";
  version: 2;
  source: string;
  libraryItems: LibraryItem[];
}

const STROKE = "#1e1e1e";
const CREATED = 1;
const BLUE = "#a5d8ff";
const ORANGE = "#ffd8a8";
const PURPLE = "#d0bfff";
const YELLOW = "#fff3bf";
const MINT = "#c3fae8";
const GREEN = "#b2f2bb";
const PINK = "#eebefa";
const LEMON = "#ffec99";

const shape = (spec: IconShape): IconShape => spec;

/**
 * The default icon set as plain, editable specs. Each entry can be replaced
 * individually in the settings tab (`settings.iconOverrides`), and the very
 * same spec powers the canvas insert, the picker and the exported
 * `.excalidrawlib`, so an edit is reflected everywhere.
 */
export const DEFAULT_ICONS: IconSpec[] = [
  {
    name: "时间节点",
    elements: [
      shape({ type: "ellipse", x: 0, y: 0, w: 60, h: 60, fill: BLUE }),
      shape({ type: "text", x: 8, y: 18, w: 40, h: 25, text: "时", color: "#1e40af" }),
    ],
  },
  {
    name: "核心事件",
    elements: [
      shape({ type: "rectangle", x: 0, y: 0, w: 90, h: 60, fill: ORANGE }),
      shape({ type: "text", x: 18, y: 20, w: 54, h: 20, text: "事件" }),
    ],
  },
  {
    name: "人物",
    elements: [
      shape({ type: "ellipse", x: 28, y: 0, w: 44, h: 44, fill: PURPLE }),
      shape({ type: "rectangle", x: 20, y: 46, w: 60, h: 34, fill: PURPLE }),
      shape({ type: "text", x: 32, y: 52, w: 36, h: 20, text: "人" }),
    ],
  },
  {
    name: "文档",
    elements: [
      shape({ type: "rectangle", x: 8, y: 0, w: 64, h: 80, fill: YELLOW }),
      shape({ type: "line", x: 18, y: 20, w: 44, h: 0, points: [[0, 0], [44, 0]] }),
      shape({ type: "line", x: 18, y: 36, w: 44, h: 0, points: [[0, 0], [44, 0]] }),
      shape({ type: "line", x: 18, y: 52, w: 30, h: 0, points: [[0, 0], [30, 0]] }),
    ],
  },
  {
    name: "技术",
    elements: [
      shape({ type: "rectangle", x: 0, y: 12, w: 84, h: 56, fill: MINT }),
      shape({ type: "text", x: 16, y: 28, w: 52, h: 23, text: "技术", color: "#0b7285" }),
    ],
  },
  {
    name: "里程碑",
    elements: [
      shape({ type: "arrow", x: 0, y: 60, w: 80, h: 0, points: [[0, 0], [80, 0]] }),
      shape({ type: "ellipse", x: 40, y: 28, w: 40, h: 40, fill: GREEN }),
      shape({ type: "text", x: 48, y: 34, w: 40, h: 25, text: "★", color: "#2b8a3e" }),
    ],
  },
  {
    name: "关联",
    elements: [
      shape({ type: "ellipse", x: 0, y: 22, w: 40, h: 40, fill: PINK }),
      shape({ type: "ellipse", x: 80, y: 22, w: 40, h: 40, fill: PINK }),
      shape({ type: "arrow", x: 40, y: 42, w: 40, h: 0, points: [[0, 0], [40, 0]] }),
    ],
  },
  {
    name: "数据流",
    elements: [
      shape({ type: "rectangle", x: 0, y: 10, w: 50, h: 40, fill: BLUE }),
      shape({ type: "arrow", x: 50, y: 30, w: 40, h: 0, points: [[0, 0], [40, 0]] }),
      shape({ type: "rectangle", x: 90, y: 10, w: 50, h: 40, fill: GREEN }),
    ],
  },
  {
    name: "决策分支",
    elements: [
      shape({ type: "rectangle", x: 30, y: 0, w: 60, h: 40, fill: LEMON }),
      shape({ type: "line", x: 60, y: 40, w: 0, h: 20, points: [[0, 0], [0, 20]] }),
      shape({ type: "arrow", x: 20, y: 60, w: 40, h: 0, points: [[0, 0], [40, 0]] }),
      shape({ type: "arrow", x: 60, y: 60, w: 40, h: 0, points: [[0, 0], [40, 0]] }),
    ],
  },
  {
    name: "说明备注",
    elements: [
      shape({ type: "rectangle", x: 0, y: 0, w: 80, h: 60, fill: YELLOW }),
      shape({ type: "text", x: 28, y: 18, w: 36, h: 25, text: "注", color: "#e67700" }),
    ],
  },
];

/** Merge user overrides on top of the built-in specs (keyed by original name). */
export function resolveIconSpecs(overrides: Record<string, IconSpec> = {}): IconSpec[] {
  const defaults = new Set(DEFAULT_ICONS.map((spec) => spec.name));
  const merged = DEFAULT_ICONS.map((spec) => {
    const override = overrides[spec.name];
    if (!override?.elements?.length) return spec;
    return { name: override.name?.trim() || spec.name, elements: override.elements };
  });
  // Overrides introduced by an import (keys that are not built-in) are added.
  for (const [key, spec] of Object.entries(overrides)) {
    if (defaults.has(key) || !spec?.elements?.length) continue;
    merged.push({ name: spec.name?.trim() || key, elements: spec.elements });
  }
  return merged;
}

function element(spec: IconShape): ExcalidrawElement {
  const type = spec.type;
  const applyStyle = (el: ExcalidrawElement) => {
    el.strokeColor = spec.color ?? STROKE;
    el.strokeWidth = spec.strokeWidth ?? 2;
    el.strokeStyle = spec.strokeStyle ?? "solid";
    el.opacity = spec.opacity ?? 100;
    return el;
  };
  if (type === "text") {
    const size = spec.fontSize ?? 18;
    const el = base("text", spec.x, spec.y, Math.max(20, spec.w), spec.h);
    el.text = spec.text ?? "";
    el.originalText = el.text;
    el.fontSize = size;
    el.fontFamily = 5;
    el.textAlign = "center";
    el.verticalAlign = "middle";
    el.containerId = null;
    el.autoResize = true;
    el.lineHeight = 1.25;
    return applyStyle(el);
  }
  if (type === "arrow" || type === "line") {
    const el = base(type, spec.x, spec.y, spec.w, spec.h || 0);
    el.points =
      spec.points && spec.points.length >= 2
        ? spec.points
        : [
            [0, 0],
            [spec.w, spec.h],
          ];
    el.roughness = 0;
    if (type === "arrow") {
      el.startArrowhead = null;
      el.endArrowhead = "arrow";
    }
    return applyStyle(el);
  }
  const el = base(type, spec.x, spec.y, spec.w, spec.h);
  el.backgroundColor = spec.fill ?? "transparent";
  el.fillStyle = "solid";
  el.roundness = type === "rectangle" ? { type: 3 } : null;
  return applyStyle(el);
}

export function specToLibraryItem(spec: IconSpec): LibraryItem {
  return {
    id: `lib-${spec.name}`,
    name: spec.name,
    elements: spec.elements.map(element),
    status: "published",
    created: CREATED,
  };
}

/** A curated set of fishbone-timeline icons, usable in Excalidraw's library panel. */
export function buildIconLibrary(overrides: Record<string, IconSpec> = {}): ExcalidrawLibrary {
  return {
    type: "excalidrawlib",
    version: 2,
    source: "https://github.com/ob-fishbone/obsidian-auto-fishbone",
    libraryItems: resolveIconSpecs(overrides).map(specToLibraryItem),
  };
}

export function serializeIconLibrary(overrides: Record<string, IconSpec> = {}): string {
  return JSON.stringify(buildIconLibrary(overrides), null, 2);
}
