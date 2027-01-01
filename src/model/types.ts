/** Shared domain types for ob-bone / Auto-Fishbone. All processing is local. */

export type FilterKind =
  | "bases"
  | "folder"
  | "path"
  | "file-extension"
  | "note-property"
  | "tag"
  | "filename-regex"
  | "text-search"
  | "manual";

export interface FilterCondition {
  id: string;
  kind: FilterKind;
  expression: string;
}

export interface Theme {
  bg: string;
  border: string;
  text: string;
}

/** A configured axis: name, color, AND/OR logic and a list of conditions. */
export interface FilterGroup {
  id: string;
  name: string;
  logic: "and" | "or";
  conditions: FilterCondition[];
  theme: Theme | null;
  side: "up" | "down" | "auto";
  enabled: boolean;
}

export interface FieldMapping {
  titleTemplate: string;
  labelSource: string;
  textTemplate: string;
  tagField: string;
  excerptLength: number;
}

export interface FishboneRequest {
  topic: string;
  mainAxis: FilterGroup;
  subAxes: FilterGroup[];
  mapping: FieldMapping;
  options: {
    maxNotesPerAxis: number;
    timeFormat: "year" | "month" | "day";
    shape: "expand" | "converge";
    linkLines: boolean;
    excerptMode: "first-paragraph" | "field" | "none";
  };
}

export interface NoteRecord {
  path: string;
  basename: string;
  time: string;
  timeSource: "frontmatter.date" | "frontmatter.created" | "file.ctime";
  sortKey: number;
  fields: Record<string, unknown>;
  content: string;
  excerpt: string;
  tags: string[];
  links: string[];
  matchedAxes: string[];
}

export interface TimelineNode {
  id: string;
  time: string;
  sortKey: number;
  boneIds: string[];
}

export interface Item {
  id: string;
  /** Document title (the only headline shown on a card). */
  label: string;
  /** Optional section/heading title; the card renders "label - text". */
  text: string;
  time?: string;
  /** Vault path used as the card's clickable / previewable document link. */
  sourceNoteId: string;
}

export interface Bone {
  id: string;
  axisId: string;
  axisName: string;
  filterSummary: string;
  timeAnchor: string;
  side: "up" | "down";
  title: string;
  theme: Theme;
  items: Item[];
}

export interface Relation {
  id: string;
  from: string;
  to: string;
  type: "wikilink" | "cross-axis" | "evolution";
  label?: string;
}

/** A free-form element drawn by the user in the Excalidraw-style editor. */
/** A custom element endpoint glued to a card / bone anchor point. */
export interface AnchorBinding {
  /** Layout node id (card, title, heading, spine:bone:i, spine:tip:i) or custom element id. */
  nodeId: string;
  /** Preferred edge midpoint; `center` snaps to the middle of the shape. */
  edge?: "left" | "right" | "top" | "bottom" | "center";
  /**
   * When the target is another arrow / line, glue to its start / end / middle
   * point instead of an edge midpoint. This lets lines snap to other lines and
   * to shapes / text alike.
   */
  point?: "start" | "end" | "mid";
  /**
   * Structural snap: bind to a point along the target LINE at this ratio
   * (0 = start, 1 = end). `nodeId` then refers to a structural `line:*` id.
   * Used by card→bone and bone→spine connectors so the attach point slides
   * along the target line and stays glued while anything is dragged.
   */
  t?: number;
  /**
   * Normalized point on a layout node (0..1 of its width/height). Used by the
   * embedded start artwork so its built-in connector glues exactly to the
   * main spine while the artwork itself stays fixed to that point.
   */
  at?: { x: number; y: number };
}

export interface CustomElement {
  id: string;
  type: "rectangle" | "ellipse" | "diamond" | "arrow" | "line" | "text" | "icon" | "image";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color?: string;
  fill?: string;
  iconName?: string;
  /** Embedded artwork reference: fileId of one of the built-in heading logos. */
  imageId?: string;
  points?: number[][];
  /** Arrow / line: endpoint glued to a card or bone point (follows it when moved). */
  startBinding?: AnchorBinding;
  endBinding?: AnchorBinding;
  /**
   * Rectangle / diamond containers: layout node ids and custom element ids that
   * are grouped with this shape. Dragging the container moves every child; the
   * whole group behaves as one card.
   */
  children?: string[];
  // ---- Excalidraw-style appearance (editable in the inspector) ----
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  opacity?: number; // 0..100
  fontSize?: number;
  fontFamily?: string;
  /**
   * Elements inserted together from one .excalidrawlib item share a group id.
   * Dragging any member moves the whole group, just like Excalidraw groups.
   */
  groupId?: string;
  /** Human readable label shown in the inspector / library export. */
  name?: string;
  locked?: boolean;
}

/** A patch applied from the inspector to cards and free-form elements alike. */
export interface ElementStylePatch {
  color?: string;
  fill?: string;
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  opacity?: number;
  fontSize?: number;
  text?: string;
  /** Font family for text; persisted on node card styles. */
  fontFamily?: string;
  /** Text colour; persisted on node card styles. */
  textColor?: string;
  /** Heading label area override; only meaningful for the heading node. */
  labelRect?: LabelRect;
}

/** Editable definition of one built-in icon (settings → 图标库). */
export interface IconShape {
  type: "rectangle" | "ellipse" | "diamond" | "line" | "arrow" | "text" | "image";
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  color?: string;
  fill?: string;
  points?: number[][];
  strokeWidth?: number;
  strokeStyle?: "solid" | "dashed" | "dotted";
  opacity?: number;
  fontSize?: number;
  /** Built-in artwork id for image shapes (a `HeadingLogo.fileId`). */
  imageId?: string;
}

export interface IconSpec {
  /** Display name shown in the icon picker and in the Excalidraw library. */
  name: string;
  elements: IconShape[];
}

/** One item of an imported .excalidrawlib (or a selection exported as a lib). */
export interface LibraryItemSpec {
  name: string;
  elements: IconShape[];
}

/** Normalized rectangle (fractions of the artwork viewBox) for the heading name. */
export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Editable definition of card appearance overrides. */
export interface CardStyle {
  bg?: string;
  border?: string;
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  strokeWidth?: number;
  opacity?: number;
  /** Overrides the built-in logo label area so long names can be given room. */
  labelRect?: LabelRect;
}

/**
 * Background of the whole editing area. Nothing is set by default: the stage
 * is transparent and inherits the Obsidian theme. Both the colour and image
 * are optional; an image can be a vault path, a data URI or an http(s) URL.
 */
export interface CanvasBackground {
  /** CSS colour, e.g. #ffffff / rgba(...). Empty means no colour override. */
  color?: string;
  /** Vault path, data URI or URL of a background picture. */
  image?: string;
  /** How the picture fills the view. `tile` repeats it at natural size. */
  mode?: "cover" | "contain" | "stretch" | "tile";
  /** Picture opacity in 0..100 (the background colour is not affected). */
  imageOpacity?: number;
  /** Draw a subtle dot grid on top of the background (off by default). */
  grid?: boolean;
}

/** User edits made in the interactive canvas; merged on top of the deterministic layout. */
export interface LayoutOverrides {
  /** Bumped when the geometry changes; stale coordinates from older versions are ignored. */
  layoutVersion?: number;
  positions: Record<string, { x: number; y: number }>;
  texts: Record<string, { label?: string; summary?: string }>;
  /** Legacy "hide" list; kept so older files still open. New deletes go to deletedCards. */
  hidden: string[];
  viewport?: { zoom: number; panX: number; panY: number };
  customElements?: CustomElement[];
  /** Cards removed by the user. Unlike `hidden`, "reset view" does NOT bring them back. */
  deletedCards?: string[];
  /** Manual width/height overrides for cards and free-form shapes. */
  sizes?: Record<string, { w: number; h: number }>;
  /** Per-card colour / typography overrides from the inspector. */
  cardStyles?: Record<string, CardStyle>;
  /** Per-document canvas background. Falls back to the global default. */
  background?: CanvasBackground;
  /**
   * Absolute world X of the main spine's tail end (the arrow tip), stored in
   * the visible coordinate space (after any converge mirror). Lets the user
   * trim the long axis left behind after dragging bones. `undefined` = full
   * automatic length. Clamped at layout time so it never passes the last bone.
   */
  spineEndX?: number;
}

export const LAYOUT_VERSION = 6;
/** v2 cards show only the note title / section; v1 stored field labels and excerpts. */
export const ITEM_FORMAT_VERSION = 2;

/** Migrate older cards to the title + link format (runs once per file). */
export function normalizeItemCards(data: FishboneData): void {
  const meta = data.meta as FishboneData["meta"] & { itemFormat?: number };
  if (meta.itemFormat === ITEM_FORMAT_VERSION) return;
  for (const bone of data.bones ?? []) {
    for (const item of bone.items ?? []) {
      const base = (item.sourceNoteId ?? "")
        .split("/")
        .pop()
        ?.replace(/\.md$/i, "")
        .trim();
      if (base) item.label = base;
      item.text = "";
    }
  }
  meta.itemFormat = ITEM_FORMAT_VERSION;
}

/** Normalize a loaded file: drop geometry from older layouts but keep text edits and shapes. */
export function normalizeLayout(data: FishboneData): void {
  normalizeItemCards(data);
  // Old files carry a three-tier density; map it once onto the continuous
  // spread slider so they open with (almost) the same geometry they had.
  if (data.meta.spread === undefined && data.meta.density) {
    data.meta.spread = spreadFromDensity(data.meta.density);
  }
  if (data.meta.spread !== undefined) {
    data.meta.spread = clampSpread(data.meta.spread);
  }
  if (!data.layout) {
    data.layout = emptyLayout();
    return;
  }
  data.layout.deletedCards ??= [];
  data.layout.sizes ??= {};
  data.layout.cardStyles ??= {};
  data.layout.customElements ??= [];
  data.layout.texts ??= {};
  data.layout.positions ??= {};
  data.layout.hidden ??= [];
  if (data.layout.layoutVersion === LAYOUT_VERSION) return;
  data.layout = {
    ...data.layout,
    layoutVersion: LAYOUT_VERSION,
    positions: {},
    hidden: [],
    viewport: undefined,
  };
}

export interface FishboneData {
  meta: {
    topic: string;
    generatedAt: string;
    sourceNoteCount: number;
    shape: "expand" | "converge";
    rules: FishboneRequest;
    /** 2 = cards carry only the document title / section (see ITEM_FORMAT_VERSION). */
    itemFormat?: number;
    /**
     * Continuous fishbone length factor (0.8–1.5). Only structural spacing and
     * bone length are scaled; card sizes and font sizes never change.
     */
    spread?: number;
    /** Legacy three-tier density from older files; only read for migration to `spread`. */
    density?: LayoutDensity;
    /**
     * Uniform scale of the embedded start artwork (0.6–2.5, default 1).
     * Scaling keeps the SVG's aspect ratio so the name label always stays on
     * the filled region; the main spine stays glued to the artwork port.
     */
    logoScale?: number;
  };
  timeline: TimelineNode[];
  bones: Bone[];
  relations: Relation[];
  layout?: LayoutOverrides;
}

export function emptyLayout(): LayoutOverrides {
  return {
    layoutVersion: LAYOUT_VERSION,
    positions: {},
    texts: {},
    hidden: [],
    deletedCards: [],
    sizes: {},
    cardStyles: {},
    customElements: [],
  };
}

/** True when a file name ends with the configured auto-open suffix (e.g. fishidone.md). */
export function matchesAutoOpenSuffix(fileName: string, suffix: string): boolean {
  const normalized = suffix.trim().toLowerCase();
  return normalized.length > 0 && fileName.toLowerCase().endsWith(normalized);
}

export type LineStyle =
  | { kind: "bone"; color: string; width: number; arrow?: true }
  | { kind: "item-link"; color: string; width: 1.5; dash: string }
  | { kind: "evolution"; color: string; width: 2; dash: string; arrow: true }
  | { kind: "wikilink"; color: string; width: 2; curve: true }
  | { kind: "cross-axis"; color: string; width: 1.5; dash: string };

export interface LayoutNode {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: "heading" | "title" | "item" | "timeline" | "anchor";
  label: string;
  summary?: string;
  theme?: Theme;
  sourceNoteId?: string;
  boneId?: string;
  axisName?: string;
  /** Index of the big bone this node hangs on (used for side-constrained dragging). */
  boneIndex?: number;
  /** Card edge the bone / connector attaches to (filter cards use top/bottom). */
  attach?: "left" | "right" | "top" | "bottom";
  /** Inspector overrides (font size, opacity, border width). */
  cardStyle?: CardStyle;
}

/** A line resolved to coordinates, retaining node ids so dragging reflows it. */
export interface LayoutLine {
  id: string;
  from: string;
  to: string;
  fromAnchor?: "center" | "left" | "right" | "top" | "bottom";
  toAnchor?: "center" | "left" | "right" | "top" | "bottom";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  style: LineStyle;
  /**
   * Optional structural snap bindings. When present, `lineEndpoints()` resolves
   * the endpoint from the bound target instead of the stored coordinate, so
   * card↔bone and bone↔spine links stay attached while anything is dragged.
   */
  startBinding?: AnchorBinding;
  endBinding?: AnchorBinding;
}

export interface LayoutModel {
  width: number;
  height: number;
  spineY: number;
  heading: { x: number; y: number; name: string; color: string };
  /** Artwork used for the fixed structure start (fish head or origin). */
  headingLogo?: "fish" | "origin";
  /** Normalized artwork point glued to the spine; also the resize pivot. */
  headingAnchor?: { x: number; y: number };
  /**
   * Visible-world X bounds of the spine's free tail. `defaultTailX` is the
   * full automatic length; `tailX` is the (possibly trimmed) current end.
   */
  spineTail?: {
    headX: number;
    tailX: number;
    defaultTailX: number;
    /** Shortest allowed tail (just past the outermost bone). */
    trimmedX: number;
    minX: number;
    maxX: number;
  };
  nodes: LayoutNode[];
  lines: LayoutLine[];
}

export function anchorPoint(node: LayoutNode, anchor: LayoutLine["fromAnchor"]): { x: number; y: number } {
  switch (anchor) {
    case "left":
      return { x: node.x, y: node.y + node.h / 2 };
    case "right":
      return { x: node.x + node.w, y: node.y + node.h / 2 };
    case "top":
      return { x: node.x + node.w / 2, y: node.y };
    case "bottom":
      return { x: node.x + node.w / 2, y: node.y + node.h };
    default:
      return { x: node.x + node.w / 2, y: node.y + node.h / 2 };
  }
}

/** Where the editing toolbar / property panel sits around the canvas. */
export type EditorPanelPosition = "top" | "bottom" | "left" | "right";

/**
 * Legacy three-tier density, kept only so old files/settings can be migrated
 * to the continuous `spread` slider. New code must use `spread`, not density.
 */
export type LayoutDensity = "compact" | "standard" | "loose";

/** Continuous fishbone length factor: 0.8 = tightest, 1 = current, 1.5 = longest. */
export const SPREAD_MIN = 0.8;
export const SPREAD_MAX = 1.5;
export const DEFAULT_SPREAD = 1;

/** Clamp any incoming spread (including persisted user data) to a safe range. */
export function clampSpread(value: unknown, fallback = DEFAULT_SPREAD): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(SPREAD_MAX, Math.max(SPREAD_MIN, numeric));
}

/** Convert an old three-tier density value into its closest continuous spread. */
export function spreadFromDensity(density?: LayoutDensity): number {
  if (density === "compact") return 0.82;
  if (density === "standard") return 0.91;
  return DEFAULT_SPREAD;
}

export interface PluginSettings {
  timeFields: string[];
  timeFormat: "year" | "month" | "day";
  titleTemplate: string;
  labelSource: string;
  textTemplate: string;
  tagField: string;
  excerptLength: number;
  linkLines: boolean;
  excerptMode: "first-paragraph" | "field" | "none";
  shape: "expand" | "converge";
  nodeJump: boolean;
  /** Draw wikilink curves between note cards (off by default to keep the fishbone clean). */
  showLinkLines: boolean;
  storageFolder: string;
  fileNameTemplate: string;
  autoOpenSuffix: string;
  lastFilePath: string;
  /**
   * Shadow copies of the last few diagrams, keyed by file path. The Excalidraw
   * plugin rewrites the whole .md file when it saves, which strips the
   * AUTO-FISHBONE:META comment; these backups let us restore the structure.
   */
  structureBackups?: Record<string, { savedAt: number; meta: string }>;
  /**
   * Per-icon overrides for the built-in icon library, keyed by the original
   * icon name. Each value can rename the icon and replace its shapes.
   */
  iconOverrides?: Record<string, IconSpec>;
  /**
   * Imported .excalidrawlib files, keyed by library name. Each value is the
   * list of items that can be inserted onto the canvas from the library picker.
   */
  libraries?: Record<string, LibraryItemSpec[]>;
  /** Defaults applied to newly drawn shapes (inspector can change them later). */
  defaultStrokeColor?: string;
  defaultFillColor?: string;
  defaultStrokeWidth?: number;
  /**
   * Editing toolbar position. `top`/`bottom` use a horizontal bar;
   * `left`/`right` use a narrow vertical, scrollable bar. The property
   * inspector floats on the opposite side so the two never overlap.
   */
  editorPanelPosition?: EditorPanelPosition;
  /** Collapse the whole editing menu into a small edge handle. */
  editorPanelHidden?: boolean;
  /** User-defined order of toolbar menu items (`data-menu-id` values). */
  editorPanelOrder?: string[];
  /** Global fallback canvas background (a document can override it). */
  defaultBackground?: CanvasBackground;
  /**
   * Editing state for the "open a single note as a fishbone" mode, keyed by
   * the note path. Kept here so the original note is never rewritten.
   */
  singleDocLayouts?: Record<string, string>;
  /** Max number of big bones (sections) when rendering one note by reading order. */
  singleDocMaxSections?: number;
  /** Max cards per section when rendering one note by reading order. */
  singleDocMaxBlocks?: number;
  /** Max characters of each content block shown on a card. */
  singleDocMaxChars?: number;
  /** Fishbone length applied to newly generated fishbones (default: 100%). */
  layoutSpread?: number;
  /** Legacy three-tier default; only read once to migrate to `layoutSpread`. */
  layoutDensity?: LayoutDensity;
}

export const DEFAULT_THEMES: Theme[] = [
  { bg: "#f0f8ff", border: "#1890ff", text: "#0050b3" },
  { bg: "#f9f0ff", border: "#9254de", text: "#531dab" },
  { bg: "#f6ffed", border: "#52c41a", text: "#237804" },
  { bg: "#fff7e6", border: "#fa8c16", text: "#d46b08" },
  { bg: "#fff1f0", border: "#ff4d4f", text: "#cf1322" },
  { bg: "#e6fffb", border: "#13a8a8", text: "#006d75" },
  { bg: "#fff0f6", border: "#eb2f96", text: "#c41d7f" },
];

export const DEFAULT_SETTINGS: PluginSettings = {
  timeFields: ["date", "created"],
  timeFormat: "year",
  titleTemplate: "{{date}} · {{title}}",
  labelSource: "核心要点",
  textTemplate: "{{excerpt}}",
  tagField: "tags",
  excerptLength: 120,
  linkLines: true,
  excerptMode: "first-paragraph",
  shape: "expand",
  nodeJump: true,
  showLinkLines: false,
  storageFolder: "Auto-Fishbone",
  fileNameTemplate: "fishidone",
  autoOpenSuffix: "fishidone.md",
  lastFilePath: "",
  iconOverrides: {},
  libraries: {},
  defaultStrokeColor: "#1e1e1e",
  defaultFillColor: "transparent",
  defaultStrokeWidth: 2,
  editorPanelPosition: "top",
  editorPanelHidden: false,
  editorPanelOrder: [],
  defaultBackground: {},
  singleDocLayouts: {},
  singleDocMaxSections: 12,
  singleDocMaxBlocks: 20,
  singleDocMaxChars: 60,
  layoutSpread: DEFAULT_SPREAD,
};

let counter = 0;
export function uid(prefix: string): string {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export function createDefaultRequest(topic: string, settings: PluginSettings): FishboneRequest {
  return {
    topic,
    mainAxis: {
      id: uid("axis"),
      name: "主轴",
      logic: "or",
      conditions: [],
      theme: null,
      side: "auto",
      enabled: true,
    },
    subAxes: [],
    mapping: {
      titleTemplate: settings.titleTemplate,
      labelSource: settings.labelSource,
      textTemplate: settings.textTemplate,
      tagField: settings.tagField,
      excerptLength: settings.excerptLength,
    },
    options: {
      maxNotesPerAxis: 40,
      timeFormat: settings.timeFormat,
      shape: settings.shape,
      linkLines: settings.linkLines,
      excerptMode: settings.excerptMode,
    },
  };
}

export function createDefaultGroup(name: string, index: number): FilterGroup {
  return {
    id: uid("axis"),
    name,
    logic: "or",
    conditions: [],
    theme: null,
    side: index % 2 === 0 ? "up" : "down",
    enabled: true,
  };
}
