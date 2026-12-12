import type {
  AnchorBinding,
  CanvasBackground,
  CustomElement,
  ElementStylePatch,
  LayoutLine,
  LayoutModel,
  LayoutNode,
  LibraryItemSpec,
} from "../model/types";
import { libraryThumbnailSvg } from "./LibraryPreview";
import { logoByFileId } from "./Logos";
import {
  clampLogoScale,
  DEFAULT_LOGO_SCALE,
  dragLabelRect,
  HEADING_LOGOS,
  labelRectToWorld,
  resolveLabelRect,
  type LabelDragMode,
} from "./Logos";
import { sketchEllipse, sketchLine, sketchRect } from "./SketchPaths";

const SVG_NS = "http://www.w3.org/2000/svg";
/** Ratios sampled along a structural line when looking for a snap target. */
const SNAP_RATIOS = [0, 0.25, 0.5, 0.75, 1];

export type RenderTool =
  | "select"
  | "pan"
  | "rectangle"
  | "ellipse"
  | "diamond"
  | "arrow"
  | "line"
  | "text"
  | "eraser";

export type AlignMode = "left" | "right" | "top" | "bottom" | "centerH" | "centerV";
type Edge = "left" | "right" | "top" | "bottom" | "center";
type Rect = { x: number; y: number; w: number; h: number };
type Point = { x: number; y: number };

export interface DrawDefaults {
  color: string;
  fill: string;
  strokeWidth: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  opacity: number;
}

export interface RenderCallbacks {
  onNodeMove: (id: string, x: number, y: number) => void;
  /** Bulk move used when a container drags its grouped cards. */
  onNodesMove: (moves: Array<{ id: string; x: number; y: number }>) => void;
  onNodeEdit: (id: string, label: string, summary: string) => void;
  onNodeDelete: (id: string) => void;
  onNodeClick: (sourceNoteId: string) => void;
  /** Hovering a card's document link should show Obsidian's page preview. */
  onLinkHover: (event: MouseEvent, sourceNoteId: string, targetEl: HTMLElement) => void;
  onViewportChange: (zoom: number, panX: number, panY: number) => void;
  onCustomAdd: (element: CustomElement) => void;
  onCustomAddMany: (elements: CustomElement[]) => void;
  onCustomChange: (id: string, changes: Partial<CustomElement>) => void;
  onCustomChangeMany: (changes: Array<{ id: string; changes: Partial<CustomElement> }>) => void;
  onCustomDelete: (id: string) => void;
  onToolChange: (tool: RenderTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  // ---- full editing mode ----
  onSelectionChange: (ids: string[]) => void;
  onDeleteMany: (ids: string[]) => void;
  onDuplicate: (ids: string[]) => void;
  onCopy: (ids: string[]) => void;
  onPaste: (at?: Point) => void;
  onContextMenu: (event: MouseEvent, ids: string[]) => void;
  onReorder: (ids: string[], to: "front" | "back") => void;
  onStyleChange: (ids: string[], patch: ElementStylePatch) => void;
  onResizeNodes: (sizes: Array<{ id: string; w: number; h: number }>) => void;
  /** Uniform scale for the embedded start artwork (keeps the spine port glued). */
  onLogoScale: (scale: number) => void;
  /** Commit a canvas-dragged heading text area (normalized label rect). */
  onLabelRectChange: (rect: { x: number; y: number; w: number; h: number }) => void;
  /** Trim / extend the main spine's free tail to an absolute world X. */
  onSpineEndChange: (x: number) => void;
  /** Place a selected library item at a clicked world point. */
  onStampPlace: (spec: LibraryItemSpec, at: Point) => void;
  /** Snapshot the diagram once before a drag / resize / align / nudge gesture. */
  onGestureStart: () => void;
  /** Snapshot before a (possibly continuous) inspector style edit. */
  onStyleStart: () => void;
}

export interface Viewport {
  zoom: number;
  panX: number;
  panY: number;
}

interface BoneGeom {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

interface SnapPoint {
  x: number;
  y: number;
  binding: AnchorBinding;
}

interface DragTargets {
  nodeOrigins: Map<string, Point>;
  customOrigins: Map<string, Point>;
  /** Bound connectors that reflow during the gesture and must be persisted. */
  attachedBound: Set<string>;
}

function edgePoint(rect: Rect, edge: Edge): Point {
  switch (edge) {
    case "left":
      return { x: rect.x, y: rect.y + rect.h / 2 };
    case "right":
      return { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
    case "top":
      return { x: rect.x + rect.w / 2, y: rect.y };
    case "bottom":
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
    default:
      return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
  }
}

function sideOf(bone: BoneGeom, p: Point): number {
  return Math.sign(
    (bone.tx - bone.sx) * (p.y - bone.sy) - (bone.ty - bone.sy) * (p.x - bone.sx),
  );
}

function projectOnBone(bone: BoneGeom, p: Point): Point {
  const dx = bone.tx - bone.sx;
  const dy = bone.ty - bone.sy;
  const len2 = dx * dx + dy * dy || 1;
  const t = ((p.x - bone.sx) * dx + (p.y - bone.sy) * dy) / len2;
  return { x: bone.sx + t * dx, y: bone.sy + t * dy };
}

function insideRect(rect: Rect, p: Point): boolean {
  return p.x >= rect.x && p.x <= rect.x + rect.w && p.y >= rect.y && p.y <= rect.y + rect.h;
}

function insideDiamond(rect: Rect, p: Point): boolean {
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const dx = Math.abs(p.x - cx) / (rect.w / 2 || 1);
  const dy = Math.abs(p.y - cy) / (rect.h / 2 || 1);
  return dx + dy <= 1;
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Interactive two-layer canvas: SVG lines below, DOM cards above, plus a
 * top overlay for selection outlines and handles.
 *
 * Editing model (mirrors Excalidraw):
 *  - selection: click, Shift-click, marquee, Ctrl+A; Delete / Backspace removes;
 *  - tools: select / pan / shapes / arrow / line / text / eraser, single-key
 *    shortcuts V H R O D A L T E;
 *  - properties: stroke / fill / width / dash / opacity / font size / text /
 *    size, all editable from the inspector;
 *  - clipboard: Ctrl+C / Ctrl+V / Ctrl+D, undo / redo, arrow-key nudge,
 *    z-order and alignment;
 *  - right-click context menu, endpoint snapping, container grouping and
 *    one-side card dragging are all preserved.
 */
export class FishboneRenderer {
  private model!: LayoutModel;
  private callbacks!: RenderCallbacks;
  private canvas!: HTMLElement;
  private stage!: HTMLElement;
  private bgLayer!: HTMLElement;
  private background: CanvasBackground = {};
  private resolveImage?: (path: string) => string | null;
  private world!: HTMLElement;
  private svg!: SVGSVGElement;
  private customLayer!: SVGGElement;
  private overlay!: SVGSVGElement;
  private handleLayer!: SVGGElement;
  private nodeEls = new Map<string, HTMLElement>();
  private pathEls = new Map<string, SVGPathElement>();
  private boneHitEls = new Map<number, SVGPathElement>();
  private boneLineEls = new Map<number, SVGPathElement>();
  private nodeById = new Map<string, LayoutNode>();
  private selection = new Set<string>();
  private viewport: Viewport = { zoom: 1, panX: 0, panY: 0 };
  private nodeJump = true;
  private clickTimer: number | null = null;
  private cleanup: Array<() => void> = [];
  private tool: RenderTool = "select";
  private custom: CustomElement[] = [];
  private customEls = new Map<string, SVGGElement>();
  private drawing: { startX: number; startY: number; preview: SVGPathElement } | null = null;
  private snapDot: SVGCircleElement | null = null;
  private textEditor: HTMLTextAreaElement | null = null;
  private textEditorDiscard: (() => void) | null = null;
  private marquee: HTMLElement | null = null;
  /** Library item armed for click-to-place ("stamp") on the canvas. */
  private stampSpec: LibraryItemSpec | null = null;
  private stampGhost: HTMLElement | null = null;
  private spineHandle: SVGCircleElement | null = null;
  private spaceDown = false;
  private pointerTracked = false;
  private lastPointerWorld: Point = { x: 0, y: 0 };
  private drawDefaults: DrawDefaults = {
    color: "#1e1e1e",
    fill: "transparent",
    strokeWidth: 2,
    strokeStyle: "solid",
    opacity: 100,
  };

  render(
    container: HTMLElement,
    model: LayoutModel,
    callbacks: RenderCallbacks,
    nodeJump: boolean,
    initialViewport?: Viewport,
  ): HTMLElement {
    this.destroy();
    this.model = model;
    this.callbacks = callbacks;
    this.nodeJump = nodeJump;
    this.custom = [];
    this.customEls.clear();
    this.nodeById = new Map(model.nodes.map((node) => [node.id, node]));
    this.viewport = initialViewport ? { ...initialViewport } : { zoom: 1, panX: 0, panY: 0 };

    container.empty();
    this.stage = container.createDiv({ cls: "ob-bone-stage ob-bone-interactive" });
    this.bgLayer = this.stage.createDiv({ cls: "ob-bone-background" });
    this.canvas = this.stage.createDiv({ cls: "ob-bone-canvas" });
    this.canvas.style.width = `${model.width}px`;
    this.canvas.style.height = `${model.height}px`;

    this.svg = document.createElementNS(SVG_NS, "svg");
    this.svg.setAttribute("class", "ob-bone-svg");
    this.svg.setAttribute("width", String(model.width));
    this.svg.setAttribute("height", String(model.height));
    const defs = document.createElementNS(SVG_NS, "defs");
    defs.innerHTML =
      '<marker id="ob-bone-arrow" viewBox="0 0 10 10" refX="8" refY="5" ' +
      'markerWidth="6" markerHeight="6" orient="auto">' +
      '<path d="M 0 0 L 10 5 L 0 10 z" fill="#e67e22" /></marker>';
    this.svg.appendChild(defs);
    for (const line of model.lines) {
      const path = this.createPath(line);
      this.pathEls.set(line.id, path);
      this.svg.appendChild(path);
    }
    // Invisible wide strokes make every big bone draggable. They are appended
    // before the custom-element layer so user shapes keep click priority.
    for (const line of model.lines) {
      const match = /^line:bone:(\d+)$/.exec(line.id);
      if (!match) continue;
      const index = Number(match[1]);
      const hit = document.createElementNS(SVG_NS, "path");
      hit.setAttribute("class", "ob-bone-bone-hit");
      hit.setAttribute("fill", "none");
      hit.setAttribute("stroke", "transparent");
      hit.setAttribute("stroke-width", "20");
      hit.addEventListener("mousedown", (event) => {
        if (event.button !== 0 || this.tool !== "select") return;
        event.preventDefault();
        event.stopPropagation();
        this.startBoneDrag(event, index);
      });
      hit.addEventListener("mouseover", () =>
        this.boneLineEls.get(index)?.classList.add("is-bone-hovered"),
      );
      hit.addEventListener("mouseout", () =>
        this.boneLineEls.get(index)?.classList.remove("is-bone-hovered"),
      );
      hit.addEventListener("dblclick", (event) => event.stopPropagation());
      this.svg.appendChild(hit);
      this.boneHitEls.set(index, hit);
      const bonePath = this.pathEls.get(line.id);
      if (bonePath) this.boneLineEls.set(index, bonePath);
    }
    this.customLayer = document.createElementNS(SVG_NS, "g");
    this.customLayer.setAttribute("class", "ob-bone-custom-layer");
    this.svg.appendChild(this.customLayer);
    this.canvas.appendChild(this.svg);

    this.world = this.canvas.createDiv({ cls: "ob-bone-nodes" });
    for (const node of model.nodes) {
      if (node.kind === "anchor") continue;
      const el = this.createNode(node);
      this.nodeEls.set(node.id, el);
      this.world.appendChild(el);
    }
    // Text metrics need the elements to be in the DOM. Now that every node is
    // mounted, shrink heading names that would otherwise overflow their label.
    this.fitAllHeadingLabels();

    // A separate overlay above the cards holds selection outlines and handles.
    this.overlay = document.createElementNS(SVG_NS, "svg");
    this.overlay.setAttribute("class", "ob-bone-overlay");
    this.overlay.setAttribute("width", String(model.width));
    this.overlay.setAttribute("height", String(model.height));
    this.handleLayer = document.createElementNS(SVG_NS, "g");
    this.handleLayer.setAttribute("class", "ob-bone-handles");
    this.overlay.appendChild(this.handleLayer);
    this.canvas.appendChild(this.overlay);

    this.syncLines();
    this.createSpineHandle();
    this.applyViewport();
    this.bindStageEvents();
    this.applyBackground();
    return this.stage;
  }

  /** Arm / disarm a library item for click-to-place on the canvas. */
  setStamp(spec: LibraryItemSpec | null): void {
    this.stampSpec = spec;
    this.clearStampGhost();
    if (spec) {
      const ghost = document.createElement("div");
      ghost.className = "ob-bone-stamp-ghost";
      ghost.appendChild(libraryThumbnailSvg(spec.elements, 64));
      ghost.createSpan({ text: spec.name });
      ghost.setCssProps({ display: "none" });
      this.stage.appendChild(ghost);
      this.stampGhost = ghost;
      this.stage.addClass("is-stamping");
    } else {
      this.stage.removeClass("is-stamping");
    }
  }

  private clearStampGhost(): void {
    this.stampGhost?.remove();
    this.stampGhost = null;
  }

  /** Small draggable cap at the free tail of the main spine. */
  private createSpineHandle(): void {
    this.spineHandle = null;
    const tail = this.model.spineTail;
    if (!tail) return;
    const handle = document.createElementNS(SVG_NS, "circle");
    handle.setAttribute("class", "ob-bone-spine-handle");
    handle.setAttribute("cx", String(tail.tailX));
    handle.setAttribute("cy", String(this.model.spineY));
    handle.setAttribute("r", "7");
    handle.setAttribute("fill", "#fff");
    handle.setAttribute("stroke", "#e67e22");
    handle.setAttribute("stroke-width", "2");
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = "拖动截短/延长主轴（不可越过最后一个大刺）";
    handle.appendChild(title);
    handle.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || this.tool !== "select") return;
      event.preventDefault();
      event.stopPropagation();
      this.startSpineTailDrag(event, handle);
    });
    this.handleLayer.appendChild(handle);
    this.spineHandle = handle;
  }

  private startSpineTailDrag(event: MouseEvent, handle: SVGCircleElement): void {
    const tail = this.model.spineTail;
    if (!tail) return;
    const startX = event.clientX;
    const originX = tail.tailX;
    const scale = this.viewport.zoom;
    let started = false;
    const spinePath = this.pathEls.get("line:spine");
    const onMove = (moveEvent: MouseEvent) => {
      if (!started) {
        started = true;
        this.callbacks.onGestureStart();
      }
      const next = clamp(originX + (moveEvent.clientX - startX) / scale, tail.minX, tail.maxX);
      handle.setAttribute("cx", String(next));
      const line = this.model.lines.find((entry) => entry.id === "line:spine");
      if (spinePath && line) {
        const headIsStart = line.startBinding?.nodeId === "spine:start";
        const x1 = headIsStart ? line.x1 : next;
        const x2 = headIsStart ? next : line.x2;
        spinePath.setAttribute("d", `M ${x1} ${this.model.spineY} L ${x2} ${this.model.spineY}`);
      }
      this.callbacks.onSpineEndChange(next);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  destroy(): void {
    if (this.clickTimer !== null) {
      window.clearTimeout(this.clickTimer);
      this.clickTimer = null;
    }
    this.closeTextEditor(false);
    for (const off of this.cleanup) off();
    this.cleanup = [];
    this.marquee?.remove();
    this.marquee = null;
    this.clearStampGhost();
    this.stampSpec = null;
    this.stage?.removeClass("is-stamping");
    this.spineHandle = null;
    this.nodeEls.clear();
    this.pathEls.clear();
    this.boneHitEls.clear();
    this.boneLineEls.clear();
    this.customEls.clear();
    this.selection.clear();
    this.snapDot = null;
    this.spaceDown = false;
    this.pointerTracked = false;
  }

  getViewport(): Viewport {
    return { ...this.viewport };
  }

  setTool(tool: RenderTool): void {
    this.tool = tool;
    this.canvas?.setAttribute("data-tool", tool);
    if (tool !== "select") {
      if (this.stampSpec) this.setStamp(null);
      this.selection.clear();
      this.markSelection();
    }
  }

  getTool(): RenderTool {
    return this.tool;
  }

  setDrawDefaults(defaults: Partial<DrawDefaults>): void {
    Object.assign(this.drawDefaults, defaults);
  }

  /**
   * Configure the canvas background. The resolver turns a vault path into a
   * resource URL (Obsidian's app.vault.getResourcePath). The background layer
   * covers the whole editable stage, not just the fishbone canvas rectangle.
   */
  setBackground(
    background: CanvasBackground | undefined,
    resolveImage?: (path: string) => string | null,
  ): void {
    this.background = background ?? {};
    if (resolveImage) this.resolveImage = resolveImage;
    this.applyBackground();
  }

  private applyBackground(): void {
    if (!this.bgLayer) return;
    const bg = this.background;
    const layer = this.bgLayer;
    layer.empty();
    layer.removeAttribute("style");
    layer.removeClass("has-image", "has-grid");

    if (bg.color) layer.style.backgroundColor = bg.color;
    if (bg.image) {
      const url = this.resolveImage?.(bg.image) ?? bg.image;
      const image = document.createElement("div");
      image.className = "ob-bone-background-image";
      image.style.backgroundImage = `url("${url.replace(/"/g, "%22")}")`;
      const mode = bg.mode ?? "cover";
      image.style.backgroundSize = mode === "stretch" ? "100% 100%" : mode === "tile" ? "auto" : mode;
      image.style.backgroundRepeat = mode === "tile" ? "repeat" : "no-repeat";
      image.setCssProps({ "background-position": "center" });
      if (bg.imageOpacity !== undefined) image.style.opacity = String(clamp(bg.imageOpacity, 0, 100) / 100);
      layer.appendChild(image);
      layer.addClass("has-image");
    }
    if (bg.grid) {
      const grid = document.createElement("div");
      grid.className = "ob-bone-background-grid";
      layer.appendChild(grid);
      layer.addClass("has-grid");
    }
  }

  /** Render user-drawn free-form elements on top of the fishbone lines. */
  setCustom(elements: CustomElement[]): void {
    this.custom = elements;
    if (!this.customLayer) return;
    this.customLayer.textContent = "";
    this.customEls.clear();
    for (const el of elements) {
      const group = document.createElementNS(SVG_NS, "g");
      group.setAttribute("class", "ob-bone-custom");
      group.dataset.customId = el.id;
      group.dataset.customType = el.type;
      this.drawCustomContent(group, el);
      this.bindCustomEvents(group, el);
      this.customLayer.appendChild(group);
      this.customEls.set(el.id, group);
    }
    this.reflowCustom();
    this.drawHandles();
  }

  // ------------------------------------------------------------- selection

  getSelection(): string[] {
    return [...this.selection];
  }

  setSelection(ids: string[]): void {
    this.selection = new Set(
      ids.filter((id) => this.nodeEls.has(id) || this.customEls.has(id)),
    );
    this.markSelection();
  }

  selectAll(): string[] {
    const ids = [
      ...this.model.nodes
        .filter((node) => node.kind !== "anchor" && node.kind !== "timeline" && this.nodeEls.has(node.id))
        .map((node) => node.id),
      ...this.custom.map((el) => el.id),
    ];
    this.setSelection(ids);
    return ids;
  }

  private select(id: string | null, additive = false): void {
    if (!id) {
      if (!additive) {
        this.selection.clear();
        this.markSelection();
      }
      return;
    }
    if (additive) {
      if (this.selection.has(id)) this.selection.delete(id);
      else this.selection.add(id);
    } else if (!this.selection.has(id)) {
      this.selection.clear();
      this.selection.add(id);
    }
    this.markSelection();
  }

  private markSelection(): void {
    for (const [id, el] of this.nodeEls) el.toggleClass("is-selected", this.selection.has(id));
    for (const [id, el] of this.customEls) el.toggleClass("is-selected", this.selection.has(id));
    this.drawHandles();
    this.callbacks.onSelectionChange([...this.selection]);
  }

  deleteSelection(): void {
    if (!this.selection.size) return;
    const ids = [...this.selection];
    this.selection.clear();
    this.callbacks.onDeleteMany(ids);
  }

  duplicateSelection(): void {
    if (this.selection.size) this.callbacks.onDuplicate([...this.selection]);
  }

  copySelection(): void {
    if (this.selection.size) this.callbacks.onCopy([...this.selection]);
  }

  reorderSelection(to: "front" | "back"): void {
    if (this.selection.size) this.callbacks.onReorder([...this.selection], to);
  }

  /** Align the current multi-selection like Excalidraw's align actions. */
  alignSelection(mode: AlignMode): void {
    if (this.selection.size < 2) return;
    const entries = [...this.selection]
      .map((id) => {
        const custom = this.custom.find((entry) => entry.id === id);
        const rect = custom ? this.customBoundingRect(custom) : this.rectOfNode(id);
        return { id, custom, rect };
      })
      .filter((entry): entry is { id: string; custom: CustomElement | undefined; rect: Rect } => Boolean(entry.rect));
    if (entries.length < 2) return;
    this.callbacks.onGestureStart();
    const minX = Math.min(...entries.map((entry) => entry.rect.x));
    const maxX = Math.max(...entries.map((entry) => entry.rect.x + entry.rect.w));
    const minY = Math.min(...entries.map((entry) => entry.rect.y));
    const maxY = Math.max(...entries.map((entry) => entry.rect.y + entry.rect.h));
    const moves: Array<{ id: string; x: number; y: number }> = [];
    const changes: Array<{ id: string; changes: Partial<CustomElement> }> = [];
    for (const entry of entries) {
      const { rect } = entry;
      let x = rect.x;
      let y = rect.y;
      if (mode === "left") x = minX;
      else if (mode === "right") x = maxX - rect.w;
      else if (mode === "top") y = minY;
      else if (mode === "bottom") y = maxY - rect.h;
      else if (mode === "centerH") x = (minX + maxX) / 2 - rect.w / 2;
      else if (mode === "centerV") y = (minY + maxY) / 2 - rect.h / 2;
      if (entry.custom) {
        entry.custom.x = Math.round(x);
        entry.custom.y = Math.round(y);
        this.redrawCustom(entry.id);
        changes.push({ id: entry.id, changes: { x: entry.custom.x, y: entry.custom.y } });
      } else {
        const card = this.nodeEls.get(entry.id);
        const node = this.nodeById.get(entry.id);
        if (card && node) {
          card.style.left = `${x}px`;
          card.style.top = `${y}px`;
          node.x = x;
          node.y = y;
          moves.push({ id: entry.id, x, y });
        }
      }
    }
    if (moves.length) this.callbacks.onNodesMove(moves);
    if (changes.length) this.callbacks.onCustomChangeMany(changes);
    this.syncLines();
    this.reflowCustom();
    this.drawHandles();
  }

  /** Open the inline editor for the single selected element (context menu). */
  editSelectedText(): void {
    if (this.selection.size !== 1) return;
    const id = [...this.selection][0];
    const custom = this.custom.find((entry) => entry.id === id);
    if (custom) {
      this.editCustomText(custom);
      return;
    }
    const node = this.nodeById.get(id);
    const card = this.nodeEls.get(id);
    if (node && card) this.startEdit(node, card);
  }

  /** Apply an inspector style patch to cards and free-form elements. */
  applyStyle(ids: string[], patch: ElementStylePatch): void {
    this.callbacks.onStyleStart();
    for (const id of ids) {
      const custom = this.custom.find((entry) => entry.id === id);
      if (custom) {
        if (patch.color !== undefined) custom.color = patch.color;
        if (patch.fill !== undefined) custom.fill = patch.fill;
        if (patch.strokeWidth !== undefined) custom.strokeWidth = patch.strokeWidth;
        if (patch.strokeStyle !== undefined) custom.strokeStyle = patch.strokeStyle;
        if (patch.opacity !== undefined) custom.opacity = patch.opacity;
        if (patch.fontSize !== undefined) custom.fontSize = patch.fontSize;
        if (patch.text !== undefined) custom.text = patch.text;
        if (patch.fontFamily !== undefined) custom.fontFamily = patch.fontFamily;
        if (patch.textColor !== undefined) custom.color = patch.textColor;
        this.redrawCustom(id);
        continue;
      }
      const card = this.nodeEls.get(id);
      if (!card) continue;
      if (patch.color !== undefined) card.style.setProperty("--ob-bone-accent", patch.color);
      if (patch.fill !== undefined) card.style.setProperty("--ob-bone-bg", patch.fill);
      if (patch.strokeWidth !== undefined) card.style.borderWidth = `${patch.strokeWidth}px`;
      if (patch.opacity !== undefined) card.style.opacity = String(clamp(patch.opacity, 10, 100) / 100);
      if (patch.textColor !== undefined) card.style.setProperty("--ob-bone-text", patch.textColor);
      const headingLabel = card.querySelector<HTMLElement>(".ob-bone-heading-label");
      if (patch.fontSize !== undefined) {
        card.style.fontSize = `${patch.fontSize}px`;
        card.querySelectorAll<HTMLElement>(
          ".ob-bone-item-title, .ob-bone-card-title, .ob-bone-card-summary",
        ).forEach((child) => (child.style.fontSize = `${patch.fontSize}px`));
        if (headingLabel) headingLabel.dataset.baseFontSize = String(patch.fontSize);
      }
      if (patch.fontFamily !== undefined) {
        card.style.setProperty("--ob-bone-font", patch.fontFamily);
        card.querySelectorAll<HTMLElement>(
          ".ob-bone-item-title, .ob-bone-card-title, .ob-bone-card-summary, .ob-bone-heading-title, .ob-bone-heading-sub",
        ).forEach((child) => (child.style.fontFamily = patch.fontFamily!));
      }
      if (patch.labelRect && headingLabel && this.model.headingLogo) {
        const logo = HEADING_LOGOS[this.model.headingLogo];
        const rect = resolveLabelRect(logo.label, patch.labelRect);
        headingLabel.style.left = `${rect.x * 100}%`;
        headingLabel.style.top = `${rect.y * 100}%`;
        headingLabel.style.width = `${rect.w * 100}%`;
        headingLabel.style.height = `${rect.h * 100}%`;
      }
      if (headingLabel) this.fitHeadingLabel(card);
    }
    this.drawHandles();
    this.callbacks.onStyleChange(ids, patch);
  }

  /** Resize every selected element to the given size. */
  resizeSelection(w: number, h: number): void {
    const headingLogo = this.model.headingLogo ? HEADING_LOGOS[this.model.headingLogo] : null;
    if (headingLogo && this.selection.has("heading")) {
      // The artwork is not an ordinary box: an inspector size edit scales the
      // SVG graphic itself at a fixed port, exactly like dragging its handle.
      // This keeps the viewBox aspect ratio and the spine connection intact.
      const node = this.nodeById.get("heading");
      const width = clamp(Math.round(w), 24, 2000);
      const height = clamp(Math.round(h), 20, 2000);
      const wRatio = width / Math.max(1, node?.w ?? headingLogo.defaultW);
      const hRatio = height / Math.max(1, node?.h ?? headingLogo.defaultH);
      const factor = Math.abs(wRatio - 1) >= Math.abs(hRatio - 1) ? wRatio : hRatio;
      this.callbacks.onLogoScale(clampLogoScale(factor));
      return;
    }
    this.callbacks.onStyleStart();
    const width = clamp(Math.round(w), 24, 2000);
    const height = clamp(Math.round(h), 20, 2000);
    const customChanges: Array<{ id: string; changes: Partial<CustomElement> }> = [];
    const nodeSizes: Array<{ id: string; w: number; h: number }> = [];
    for (const id of this.selection) {
      const custom = this.custom.find((entry) => entry.id === id);
      if (custom) {
        if (custom.type === "arrow" || custom.type === "line") continue;
        custom.w = width;
        custom.h = height;
        this.redrawCustom(id);
        customChanges.push({ id, changes: { w: width, h: height } });
        continue;
      }
      const card = this.nodeEls.get(id);
      const node = this.nodeById.get(id);
      if (card && node) {
        card.style.width = `${width}px`;
        card.style.height = `${height}px`;
        node.w = width;
        node.h = height;
        nodeSizes.push({ id, w: width, h: height });
      }
    }
    if (customChanges.length) this.callbacks.onCustomChangeMany(customChanges);
    if (nodeSizes.length) this.callbacks.onResizeNodes(nodeSizes);
    this.syncLines();
    this.reflowCustom();
    this.drawHandles();
  }

  /** Programmatic text edit (used by the inspector). */
  editNodeText(id: string, label: string, summary: string): void {
    const card = this.nodeEls.get(id);
    if (!card) return;
    const node = this.nodeById.get(id);
    if (node?.kind === "item") {
      const titleEl = card.querySelector<HTMLElement>(".ob-bone-item-title");
      if (titleEl) {
        const text = summary ? `${label} - ${summary}` : label;
        titleEl.textContent = text;
        titleEl.title = text;
      }
    } else {
      const titleEl = card.querySelector<HTMLElement>(".ob-bone-card-title, .ob-bone-heading-title");
      const summaryEl = card.querySelector<HTMLElement>(".ob-bone-card-summary, .ob-bone-heading-sub");
      if (titleEl) titleEl.textContent = label;
      if (summaryEl) summaryEl.textContent = summary;
    }
    this.callbacks.onNodeEdit(id, label, summary);
  }

  /** World coordinate at the centre of the visible stage (library insertion). */
  centerWorld(): Point {
    const rect = this.stage.getBoundingClientRect();
    return {
      x: (rect.width / 2 - this.viewport.panX) / this.viewport.zoom,
      y: (rect.height / 2 - this.viewport.panY) / this.viewport.zoom,
    };
  }

  insertElements(elements: CustomElement[]): void {
    if (!elements.length) return;
    this.callbacks.onCustomAddMany(elements);
  }

  // ---------------------------------------------------------------- geometry

  private rectOfNode(id: string): Rect | null {
    const el = this.nodeEls.get(id);
    const node = this.nodeById.get(id);
    if (el) {
      return {
        x: parseFloat(el.style.left) || 0,
        y: parseFloat(el.style.top) || 0,
        w: node?.w ?? el.offsetWidth,
        h: node?.h ?? el.offsetHeight,
      };
    }
    if (node && (node.w > 0 || node.h > 0)) return { x: node.x, y: node.y, w: node.w, h: node.h };
    if (node) return { x: node.x, y: node.y, w: 0, h: 0 };
    return null;
  }

  private rectOfCustom(id: string): Rect | null {
    const el = this.custom.find((entry) => entry.id === id);
    return el ? { x: el.x, y: el.y, w: el.w, h: el.h } : null;
  }

  private customBoundingRect(el: CustomElement): Rect {
    if (el.type === "arrow" || el.type === "line" || el.points) {
      const { p0, p1 } = this.customEndpoints(el);
      return {
        x: Math.min(p0.x, p1.x),
        y: Math.min(p0.y, p1.y),
        w: Math.abs(p1.x - p0.x),
        h: Math.abs(p1.y - p0.y),
      };
    }
    return { x: el.x, y: el.y, w: Math.max(el.w, 12), h: Math.max(el.h, 12) };
  }

  private boneGeometry(index: number | undefined): BoneGeom | null {
    if (index === undefined) return null;
    const root = this.nodeById.get(`spine:bone:${index}`);
    const tip = this.nodeById.get(`spine:tip:${index}`);
    if (!root || !tip) return null;
    return { sx: root.x, sy: root.y, tx: tip.x, ty: tip.y };
  }

  /**
   * Resolve a structural line's live endpoints. Explicit bindings win (they
   * may reference nodes, cards, custom elements or other structural lines at a
   * ratio `t`); the legacy `attach` edge logic remains the fallback so older
   * scenes and the evolution arrows keep working.
   */
  private lineEndpoints(
    line: LayoutLine,
    depth = 0,
  ): { x1: number; y1: number; x2: number; y2: number } {
    let { x1, y1, x2, y2 } = line;
    if (depth > 6) return { x1, y1, x2, y2 };
    const fromAttach = this.nodeById.get(line.from)?.attach;
    const toAttach = this.nodeById.get(line.to)?.attach;
    if (!line.startBinding && fromAttach) {
      const rect = this.rectOfNode(line.from);
      if (rect) {
        const p = edgePoint(rect, fromAttach);
        x1 = p.x;
        y1 = p.y;
      }
    }
    if (!line.endBinding && toAttach) {
      const rect = this.rectOfNode(line.to);
      if (rect) {
        const p = edgePoint(rect, toAttach);
        x2 = p.x;
        y2 = p.y;
      }
    }
    const start = line.startBinding ? this.resolveBinding(line.startBinding, depth + 1) : null;
    const end = line.endBinding ? this.resolveBinding(line.endBinding, depth + 1) : null;
    if (start) {
      x1 = start.x;
      y1 = start.y;
    }
    if (end) {
      x2 = end.x;
      y2 = end.y;
    }
    return { x1, y1, x2, y2 };
  }

  private syncLines(): void {
    for (const line of this.model.lines) {
      const path = this.pathEls.get(line.id);
      if (!path) continue;
      const { x1, y1, x2, y2 } = this.lineEndpoints(line);
      path.setAttribute(
        "d",
        line.style.kind === "wikilink"
          ? `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`
          : `M ${x1} ${y1} L ${x2} ${y2}`,
      );
      const match = /^line:bone:(\d+)$/.exec(line.id);
      if (match) {
        this.boneHitEls.get(Number(match[1]))?.setAttribute("d", `M ${x1} ${y1} L ${x2} ${y2}`);
      }
    }
  }

  private resolveBinding(binding?: AnchorBinding, depth = 0): Point | null {
    if (!binding || depth > 6) return null;
    // 1) Layout node (card / filter / heading / anchor). When no explicit edge
    //    is stored, fall back to the node's own attach side so converge mirror
    //    (which flips `attach`) keeps the connection on the correct edge.
    const node = this.nodeById.get(binding.nodeId);
    if (node) {
      if (node.kind === "anchor") return { x: node.x, y: node.y };
      const rect = this.rectOfNode(binding.nodeId);
      if (!rect) return null;
      // Embedded artwork exposes an exact normalized connector port. This is
      // what makes the fish head / origin touch the spine with zero gap.
      if (binding.at) {
        return {
          x: rect.x + rect.w * binding.at.x,
          y: rect.y + rect.h * binding.at.y,
        };
      }
      const edge = (binding.edge ?? node.attach ?? "center") as Edge;
      return edgePoint(rect, edge);
    }
    // 2) Structural fishbone line (line:spine / line:bone:i / line:item:*).
    //    `t` picks a ratio point along the line — this is the glue that keeps a
    //    card's short connector attached to its big bone while dragging.
    const structural = this.model.lines.find((entry) => entry.id === binding.nodeId);
    if (structural) {
      const { x1, y1, x2, y2 } = this.lineEndpoints(structural, depth + 1);
      if (binding.point === "start") return { x: x1, y: y1 };
      if (binding.point === "end") return { x: x2, y: y2 };
      const t = binding.t ?? 0.5;
      return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t };
    }
    // 3) Free-form element. Arrows / lines expose start / end / mid (and ratio
    //    `t`) points so connectors can snap to other lines. A depth guard
    //    keeps two mutually bound connectors from recursing forever.
    const target = this.custom.find((entry) => entry.id === binding.nodeId);
    if (!target) return null;
    const isConnector = target.type === "arrow" || target.type === "line" || Boolean(target.points);
    if (isConnector || binding.point || binding.t !== undefined) {
      if (depth > 5) return null;
      const { p0, p1 } = this.customEndpoints(target, depth + 1);
      if (binding.point === "start") return p0;
      if (binding.point === "end") return p1;
      if (binding.t !== undefined) {
        return { x: p0.x + (p1.x - p0.x) * binding.t, y: p0.y + (p1.y - p0.y) * binding.t };
      }
      return { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 };
    }
    const rect = this.rectOfCustom(binding.nodeId);
    return rect ? edgePoint(rect, (binding.edge ?? "center") as Edge) : null;
  }

  /** Absolute endpoints of an arrow / line element. */
  private customEndpoints(el: CustomElement, depth = 0): { p0: Point; p1: Point } {
    const points = el.points ?? [
      [0, 0],
      [el.w, el.h],
    ];
    const local0 = points[0] ?? [0, 0];
    const local1 = points[points.length - 1] ?? [el.w, el.h];
    const p0 = this.resolveBinding(el.startBinding, depth) ?? { x: el.x + local0[0], y: el.y + local0[1] };
    const p1 = this.resolveBinding(el.endBinding, depth) ?? { x: el.x + local1[0], y: el.y + local1[1] };
    return { p0, p1 };
  }

  private applyEndpoints(el: CustomElement, p0: Point, p1: Point): void {
    const x = Math.min(p0.x, p1.x);
    const y = Math.min(p0.y, p1.y);
    el.x = Math.round(x);
    el.y = Math.round(y);
    el.w = Math.round(Math.abs(p1.x - p0.x));
    el.h = Math.round(Math.abs(p1.y - p0.y));
    el.points = [
      [Math.round(p0.x - x), Math.round(p0.y - y)],
      [Math.round(p1.x - x), Math.round(p1.y - y)],
    ];
  }

  /**
   * Every point a connector endpoint (or a dragged shape's centre) can glue
   * to: card / bone edge midpoints, plus all free-form elements — shapes,
   * text and the start / end / middle points of other arrows and lines.
   */
  private snapPoints(exclude?: Set<string>): SnapPoint[] {
    const result: SnapPoint[] = [];
    for (const node of this.model.nodes) {
      if (node.kind === "anchor") {
        result.push({ x: node.x, y: node.y, binding: { nodeId: node.id } });
        continue;
      }
      if (node.kind === "timeline") continue;
      const rect = this.rectOfNode(node.id);
      if (!rect) continue;
      for (const edge of ["left", "right", "top", "bottom"] as const) {
        const p = edgePoint(rect, edge);
        result.push({ x: p.x, y: p.y, binding: { nodeId: node.id, edge } });
      }
      const center = edgePoint(rect, "center");
      result.push({ x: center.x, y: center.y, binding: { nodeId: node.id, edge: "center" } });
    }
    for (const el of this.custom) {
      if (exclude?.has(el.id)) continue;
      if (el.type === "arrow" || el.type === "line" || el.points) {
        const { p0, p1 } = this.customEndpoints(el);
        result.push({ x: p0.x, y: p0.y, binding: { nodeId: el.id, point: "start" } });
        result.push({ x: p1.x, y: p1.y, binding: { nodeId: el.id, point: "end" } });
        result.push({
          x: (p0.x + p1.x) / 2,
          y: (p0.y + p1.y) / 2,
          binding: { nodeId: el.id, point: "mid" },
        });
        continue;
      }
      // Shapes AND text: their four edge midpoints and centre are all snap
      // targets, so a line can glue onto a text label or an icon shape.
      const rect = {
        x: el.x,
        y: el.y,
        w: Math.max(el.w, 24),
        h: Math.max(el.h, 20),
      };
      for (const edge of ["left", "right", "top", "bottom", "center"] as const) {
        const p = edgePoint(rect, edge);
        result.push({ x: p.x, y: p.y, binding: { nodeId: el.id, edge } });
      }
    }
    // Structural fishbone lines are snap targets too. Sampling each line at
    // several ratios lets a free connector glue onto the exact nearest spot on
    // a big bone, the spine, or a card's short connector — and follow on drag.
    for (const line of this.model.lines) {
      if (exclude?.has(line.id)) continue;
      if (line.style.kind === "wikilink") continue;
      const { x1, y1, x2, y2 } = this.lineEndpoints(line);
      for (const t of SNAP_RATIOS) {
        result.push({
          x: x1 + (x2 - x1) * t,
          y: y1 + (y2 - y1) * t,
          binding: { nodeId: line.id, t },
        });
      }
    }
    return result;
  }

  private nearestSnap(
    x: number,
    y: number,
    threshold = 20,
    exclude?: Set<string>,
  ): SnapPoint | null {
    let best: SnapPoint | null = null;
    let bestDistance = threshold;
    for (const point of this.snapPoints(exclude)) {
      const distance = Math.hypot(point.x - x, point.y - y);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = point;
      }
    }
    return best;
  }

  private showSnap(point: Point | null): void {
    if (!this.snapDot) {
      this.snapDot = document.createElementNS(SVG_NS, "circle");
      this.snapDot.setAttribute("class", "ob-bone-snap-dot");
      this.snapDot.setAttribute("r", "7");
      this.snapDot.setAttribute("fill", "none");
      this.snapDot.setAttribute("stroke", "#6366f1");
      this.snapDot.setAttribute("stroke-width", "2");
      this.handleLayer.appendChild(this.snapDot);
    }
    this.snapDot.style.display = point ? "" : "none";
    if (point) {
      this.snapDot.setAttribute("cx", String(point.x));
      this.snapDot.setAttribute("cy", String(point.y));
    }
  }

  // --------------------------------------------------------- custom elements

  private dashArray(style?: CustomElement["strokeStyle"]): string | null {
    if (style === "dashed") return "8,6";
    if (style === "dotted") return "2,4";
    return null;
  }

  private drawCustomContent(group: SVGGElement, el: CustomElement): void {
    group.textContent = "";
    const stroke = el.color ?? "#1e1e1e";
    const fill = el.fill ?? "transparent";
    const width = el.strokeWidth ?? 2;
    const dash = this.dashArray(el.strokeStyle);
    group.setAttribute("opacity", String(clamp(el.opacity ?? 100, 10, 100) / 100));

    if (el.type === "image") {
      const logo = logoByFileId(el.imageId);
      if (logo) {
        const img = document.createElementNS(SVG_NS, "image");
        img.setAttribute("x", String(el.x));
        img.setAttribute("y", String(el.y));
        img.setAttribute("width", String(Math.max(12, el.w)));
        img.setAttribute("height", String(Math.max(12, el.h)));
        img.setAttribute("href", logo.dataUri);
        img.setAttribute("preserveAspectRatio", "xMidYMid meet");
        img.setAttribute("pointer-events", "none");
        group.appendChild(img);
        // Transparent hit area so select / drag / double-click still work even
        // though the artwork itself ignores pointer events.
        const hit = document.createElementNS(SVG_NS, "rect");
        hit.setAttribute("x", String(el.x));
        hit.setAttribute("y", String(el.y));
        hit.setAttribute("width", String(Math.max(12, el.w)));
        hit.setAttribute("height", String(Math.max(12, el.h)));
        hit.setAttribute("fill", "transparent");
        group.appendChild(hit);
      }
      return;
    }

    if (el.type === "text") {
      const hit = document.createElementNS(SVG_NS, "rect");
      hit.setAttribute("x", String(el.x));
      hit.setAttribute("y", String(el.y));
      hit.setAttribute("width", String(Math.max(60, el.w)));
      hit.setAttribute("height", String(Math.max(24, el.h)));
      hit.setAttribute("fill", "transparent");
      group.appendChild(hit);
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", String(el.x));
      text.setAttribute("y", String(el.y + 18));
      text.setAttribute("fill", stroke);
      text.setAttribute("font-size", String(el.fontSize ?? 16));
      text.setAttribute("font-family", el.fontFamily || "Excalifont, Virgil, sans-serif");
      text.textContent = el.text ?? "文本";
      group.appendChild(text);
      return;
    }

    if (el.type === "arrow" || el.type === "line" || el.points) {
      const { p0, p1 } = this.customEndpoints(el);
      const hit = document.createElementNS(SVG_NS, "path");
      hit.setAttribute("d", `M ${p0.x} ${p0.y} L ${p1.x} ${p1.y}`);
      hit.setAttribute("fill", "none");
      hit.setAttribute("stroke", "transparent");
      hit.setAttribute("stroke-width", "14");
      group.appendChild(hit);
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", sketchLine(p0.x, p0.y, p1.x, p1.y, el.id, 0.5));
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", stroke);
      path.setAttribute("stroke-width", String(width));
      if (dash) path.setAttribute("stroke-dasharray", dash);
      if (el.type === "arrow") path.setAttribute("marker-end", "url(#ob-bone-arrow)");
      group.appendChild(path);
      return;
    }

    const groupCount = el.children?.length ?? 0;
    const path = document.createElementNS(SVG_NS, "path");
    if (el.type === "ellipse") path.setAttribute("d", sketchEllipse(el.x, el.y, el.w, el.h, el.id));
    else if (el.type === "diamond") {
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      path.setAttribute(
        "d",
        `M ${cx} ${el.y} L ${el.x + el.w} ${cy} L ${cx} ${el.y + el.h} L ${el.x} ${cy} Z`,
      );
    } else path.setAttribute("d", sketchRect(el.x, el.y, el.w, el.h, el.id));
    path.setAttribute("fill", fill);
    path.setAttribute("stroke", stroke);
    path.setAttribute("stroke-width", String(width));
    if (dash) path.setAttribute("stroke-dasharray", dash);
    group.appendChild(path);

    if (el.text) {
      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", String(el.x + el.w / 2));
      text.setAttribute("y", String(el.y + 22));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", stroke);
      text.setAttribute("font-size", String(el.fontSize ?? 15));
      text.setAttribute("font-family", el.fontFamily || "Excalifont, Virgil, sans-serif");
      text.textContent = el.text;
      group.appendChild(text);
    }
    if (groupCount > 0) {
      const badge = document.createElementNS(SVG_NS, "text");
      badge.setAttribute("x", String(el.x + 8));
      badge.setAttribute("y", String(el.y + el.h - 8));
      badge.setAttribute("fill", stroke);
      badge.setAttribute("font-size", "11");
      badge.setAttribute("opacity", "0.65");
      badge.textContent = `组合 ${groupCount}`;
      group.appendChild(badge);
    }
  }

  private redrawCustom(id: string): void {
    const el = this.custom.find((entry) => entry.id === id);
    const group = this.customEls.get(id);
    if (el && group) this.drawCustomContent(group, el);
  }

  /** Reflow arrow / line endpoints bound to cards, shapes, text or other lines. */
  private reflowCustom(): void {
    const bound = this.custom.filter(
      (el) =>
        (el.type === "arrow" || el.type === "line") && (el.startBinding || el.endBinding),
    );
    if (!bound.length) return;
    // A line can be bound to another line's endpoint. A few passes settle the
    // chain so the follower always uses the latest position of its target.
    for (let pass = 0; pass < 3; pass += 1) {
      for (const el of bound) {
        const { p0, p1 } = this.customEndpoints(el);
        this.applyEndpoints(el, p0, p1);
      }
    }
    for (const el of bound) this.redrawCustom(el.id);
    this.drawHandles();
  }

  private bindCustomEvents(group: SVGGElement, el: CustomElement): void {
    group.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      if (this.tool === "eraser") return; // stage eraser drag handles it
      if (this.tool !== "select") return; // let the stage draw on top of shapes
      event.stopPropagation();
      this.select(el.id, event.shiftKey);
      this.startElementDrag(event, el.id, null, null, el);
    });
    group.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      event.preventDefault();
      if (this.clickTimer !== null) {
        window.clearTimeout(this.clickTimer);
        this.clickTimer = null;
      }
      this.editCustomText(el);
    });
    group.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!this.selection.has(el.id)) this.select(el.id, false);
      this.callbacks.onContextMenu(event, [...this.selection]);
    });
  }

  private drawHandles(): void {
    if (!this.handleLayer) return;
    this.handleLayer
      .querySelectorAll(".ob-bone-handle, .ob-bone-resize-handle, .ob-bone-custom-outline, .ob-bone-node-outline, .ob-bone-selection-box, .ob-bone-label-box, .ob-bone-label-handle")
      .forEach((el) => el.remove());

    for (const id of this.selection) {
      const custom = this.custom.find((entry) => entry.id === id);
      const rect = custom ? this.customBoundingRect(custom) : this.rectOfNode(id);
      if (!rect) continue;
      const outline = document.createElementNS(SVG_NS, "rect");
      outline.setAttribute("class", custom ? "ob-bone-custom-outline" : "ob-bone-node-outline");
      outline.setAttribute("x", String(rect.x - 5));
      outline.setAttribute("y", String(rect.y - 5));
      outline.setAttribute("width", String(Math.max(rect.w, 8) + 10));
      outline.setAttribute("height", String(Math.max(rect.h, 8) + 10));
      outline.setAttribute("fill", "none");
      outline.setAttribute("stroke", "#6366f1");
      outline.setAttribute("stroke-width", "1");
      outline.setAttribute("stroke-dasharray", "4,3");
      outline.setAttribute("pointer-events", "none");
      this.handleLayer.appendChild(outline);
    }

    if (this.selection.size !== 1) return;
    const only = [...this.selection][0];
    const custom = this.custom.find((entry) => entry.id === only);
    if (custom) {
      if (custom.type === "arrow" || custom.type === "line") {
        const { p0, p1 } = this.customEndpoints(custom);
        for (const [index, point] of [p0, p1].entries()) {
          const handle = document.createElementNS(SVG_NS, "circle");
          handle.setAttribute("class", "ob-bone-handle");
          handle.setAttribute("cx", String(point.x));
          handle.setAttribute("cy", String(point.y));
          handle.setAttribute("r", "6");
          handle.setAttribute("fill", "#fff");
          handle.setAttribute("stroke", "#6366f1");
          handle.setAttribute("stroke-width", "2");
          handle.dataset.end = index === 0 ? "start" : "end";
          handle.addEventListener("mousedown", (event) => {
            event.stopPropagation();
            event.preventDefault();
            this.startEndpointDrag(event, custom, index === 0 ? "start" : "end");
          });
          this.handleLayer.appendChild(handle);
        }
        return;
      }
      const rect = { x: custom.x, y: custom.y, w: custom.w, h: custom.h };
      this.addResizeHandles(rect, { kind: "custom", id: custom.id });
      return;
    }
    const rect = this.rectOfNode(only);
    if (rect) this.addResizeHandles(rect, { kind: "node", id: only });

    // For the start artwork also expose its text area as a draggable frame, so
    // the diagram name can be moved / resized directly on the canvas (in
    // addition to the inspector's numeric fields).
    if (only === "heading" && rect && this.model.headingLogo) {
      this.addLabelBoxHandles(rect);
    }
  }

  /**
   * Draw a frame over the heading's current text area: a translucent body that
   * can be dragged to move the box, plus corner/edge handles to resize it.
   * Positions are world coordinates inside the artwork node.
   */
  private addLabelBoxHandles(headingRect: Rect): void {
    const logoKind = this.model.headingLogo;
    if (!logoKind) return;
    const logo = HEADING_LOGOS[logoKind];
    const headingNode = this.nodeById.get("heading");
    const labelRect = resolveLabelRect(logo.label, headingNode?.cardStyle?.labelRect);
    const box = labelRectToWorld(headingRect, labelRect);

    const body = document.createElementNS(SVG_NS, "rect");
    body.setAttribute("class", "ob-bone-label-box");
    body.setAttribute("x", String(box.x));
    body.setAttribute("y", String(box.y));
    body.setAttribute("width", String(box.w));
    body.setAttribute("height", String(box.h));
    body.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      this.startLabelRectDrag(event, "move", labelRect, headingRect, logo.label);
    });
    this.handleLayer.appendChild(body);

    const corners: Array<[LabelDragMode, number, number]> = [
      ["nw", box.x, box.y],
      ["n", box.x + box.w / 2, box.y],
      ["ne", box.x + box.w, box.y],
      ["e", box.x + box.w, box.y + box.h / 2],
      ["se", box.x + box.w, box.y + box.h],
      ["s", box.x + box.w / 2, box.y + box.h],
      ["sw", box.x, box.y + box.h],
      ["w", box.x, box.y + box.h / 2],
    ];
    for (const [mode, cx, cy] of corners) {
      const handle = document.createElementNS(SVG_NS, "rect");
      handle.setAttribute("class", "ob-bone-label-handle");
      handle.setAttribute("x", String(cx - 4));
      handle.setAttribute("y", String(cy - 4));
      handle.setAttribute("width", "8");
      handle.setAttribute("height", "8");
      handle.setAttribute("rx", "1.5");
      handle.setAttribute("fill", "#fff");
      handle.setAttribute("stroke", "#f59f00");
      handle.setAttribute("stroke-width", "1.5");
      handle.dataset.labelMode = mode;
      handle.addEventListener("mousedown", (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        this.startLabelRectDrag(event, mode, labelRect, headingRect, logo.label);
      });
      this.handleLayer.appendChild(handle);
    }
  }

  /** Live-update the heading text box while a canvas drag is in progress. */
  private applyLabelRectLive(rect: { x: number; y: number; w: number; h: number }): void {
    const card = this.nodeEls.get("heading");
    const label = card?.querySelector<HTMLElement>(".ob-bone-heading-label");
    if (!label) return;
    label.style.left = `${rect.x * 100}%`;
    label.style.top = `${rect.y * 100}%`;
    label.style.width = `${rect.w * 100}%`;
    label.style.height = `${rect.h * 100}%`;
    if (card) this.fitHeadingLabel(card);
  }

  /**
   * Canvas gesture for the heading text area. The heading artwork itself is
   * anchored and never moves; only the normalized label rectangle changes.
   */
  private startLabelRectDrag(
    event: MouseEvent,
    mode: LabelDragMode,
    origin: { x: number; y: number; w: number; h: number },
    headingRect: Rect,
    base: { x: number; y: number; w: number; h: number },
  ): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const scale = this.viewport.zoom;
    let started = false;
    let next = origin;
    const onMove = (moveEvent: MouseEvent) => {
      if (!started) {
        started = true;
        this.callbacks.onGestureStart();
      }
      // Convert world pixels into fractions of the artwork size.
      const dx = (moveEvent.clientX - startX) / scale / Math.max(1, headingRect.w);
      const dy = (moveEvent.clientY - startY) / scale / Math.max(1, headingRect.h);
      next = dragLabelRect(base, origin, mode, dx, dy);
      this.applyLabelRectLive(next);
      this.drawHandles();
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (started) this.callbacks.onLabelRectChange(next);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  private addResizeHandles(rect: Rect, target: { kind: "custom" | "node"; id: string }): void {
    const corners: Array<[string, number, number]> = [
      ["nw", rect.x, rect.y],
      ["n", rect.x + rect.w / 2, rect.y],
      ["ne", rect.x + rect.w, rect.y],
      ["e", rect.x + rect.w, rect.y + rect.h / 2],
      ["se", rect.x + rect.w, rect.y + rect.h],
      ["s", rect.x + rect.w / 2, rect.y + rect.h],
      ["sw", rect.x, rect.y + rect.h],
      ["w", rect.x, rect.y + rect.h / 2],
    ];
    for (const [corner, cx, cy] of corners) {
      const handle = document.createElementNS(SVG_NS, "rect");
      handle.setAttribute("class", "ob-bone-resize-handle");
      handle.setAttribute("x", String(cx - 4));
      handle.setAttribute("y", String(cy - 4));
      handle.setAttribute("width", "8");
      handle.setAttribute("height", "8");
      handle.setAttribute("rx", "1.5");
      handle.setAttribute("fill", "#fff");
      handle.setAttribute("stroke", "#6366f1");
      handle.setAttribute("stroke-width", "1.5");
      handle.dataset.corner = corner;
      handle.addEventListener("mousedown", (event) => {
        event.stopPropagation();
        event.preventDefault();
        this.startResizeDrag(event, target, corner, rect);
      });
      this.handleLayer.appendChild(handle);
    }
  }

  private startResizeDrag(
    event: MouseEvent,
    target: { kind: "custom" | "node"; id: string },
    corner: string,
    origin: Rect,
  ): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const scale = this.viewport.zoom;
    const isHeading = target.kind === "node" && target.id === "heading";
    const logo = isHeading && this.model.headingLogo ? HEADING_LOGOS[this.model.headingLogo] : null;
    const fixedAnchor =
      isHeading && this.model.headingAnchor
        ? {
            x: origin.x + origin.w * this.model.headingAnchor.x,
            y: origin.y + origin.h * this.model.headingAnchor.y,
          }
        : null;
    let started = false;
    let nextScale = DEFAULT_LOGO_SCALE;
    const onMove = (moveEvent: MouseEvent) => {
      if (!started) {
        started = true;
        this.callbacks.onGestureStart();
      }
      const dx = (moveEvent.clientX - startX) / scale;
      const dy = (moveEvent.clientY - startY) / scale;
      let { x, y, w, h } = origin;
      if (corner.includes("w")) {
        x = origin.x + dx;
        w = origin.w - dx;
        if (w < 24) {
          w = 24;
          x = origin.x + origin.w - 24;
        }
      } else if (corner.includes("e")) {
        w = Math.max(24, origin.w + dx);
      }
      if (corner.includes("n")) {
        y = origin.y + dy;
        h = origin.h - dy;
        if (h < 20) {
          h = 20;
          y = origin.y + origin.h - 20;
        }
      } else if (corner.includes("s")) {
        h = Math.max(20, origin.h + dy);
      }
      if (fixedAnchor && this.model.headingAnchor && logo) {
        // Scale the ARTWORK uniformly (never the SVG box alone): the viewBox
        // aspect ratio stays intact, so the label keeps sitting on the black
        // fill and the connector port stays exactly on the main spine.
        const wRatio = w / logo.defaultW;
        const hRatio = h / logo.defaultH;
        const factor = corner.includes("e") || corner.includes("w") ? wRatio : hRatio;
        nextScale = clampLogoScale(factor);
        w = Math.max(24, Math.round(logo.defaultW * nextScale));
        h = Math.max(20, Math.round(logo.defaultH * nextScale));
        const { x: ax, y: ay } = this.model.headingAnchor;
        x = fixedAnchor.x - ax * w;
        y = fixedAnchor.y - ay * h;
      }
      this.applyRectLive(target, { x, y, w, h });
      this.drawHandles();
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      if (isHeading && logo) {
        this.callbacks.onLogoScale(nextScale);
        return;
      }
      const rect =
        target.kind === "custom"
          ? this.rectOfCustom(target.id)
          : this.rectOfNode(target.id);
      if (rect) {
        if (target.kind === "custom") {
          this.callbacks.onCustomChange(target.id, { x: rect.x, y: rect.y, w: rect.w, h: rect.h });
        } else {
          this.callbacks.onResizeNodes([{ id: target.id, w: rect.w, h: rect.h }]);
          this.callbacks.onNodesMove([{ id: target.id, x: rect.x, y: rect.y }]);
        }
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  private applyRectLive(target: { kind: "custom" | "node"; id: string }, rect: Rect): void {
    if (target.kind === "custom") {
      const el = this.custom.find((entry) => entry.id === target.id);
      if (!el) return;
      el.x = Math.round(rect.x);
      el.y = Math.round(rect.y);
      el.w = Math.round(rect.w);
      el.h = Math.round(rect.h);
      this.redrawCustom(el.id);
      return;
    }
    const card = this.nodeEls.get(target.id);
    const node = this.nodeById.get(target.id);
    if (card && node) {
      card.style.left = `${rect.x}px`;
      card.style.top = `${rect.y}px`;
      card.style.width = `${rect.w}px`;
      card.style.height = `${rect.h}px`;
      node.x = rect.x;
      node.y = rect.y;
      node.w = rect.w;
      node.h = rect.h;
    }
    this.syncLines();
    this.reflowCustom();
  }

  private startEndpointDrag(event: MouseEvent, el: CustomElement, which: "start" | "end"): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = this.customEndpoints(el);
    let started = false;
    const onMove = (moveEvent: MouseEvent) => {
      if (!started) {
        started = true;
        this.callbacks.onGestureStart();
      }
      const scale = this.viewport.zoom;
      const raw = {
        x: (which === "start" ? origin.p0.x : origin.p1.x) + (moveEvent.clientX - startX) / scale,
        y: (which === "start" ? origin.p0.y : origin.p1.y) + (moveEvent.clientY - startY) / scale,
      };
      const snap = this.nearestSnap(raw.x, raw.y, 20, new Set([el.id]));
      this.showSnap(snap);
      const target = snap ?? raw;
      const p0 = which === "start" ? target : origin.p0;
      const p1 = which === "start" ? origin.p1 : target;
      this.applyEndpoints(el, p0, p1);
      if (which === "start") el.startBinding = snap?.binding;
      else el.endBinding = snap?.binding;
      this.redrawCustom(el.id);
      this.drawHandles();
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      this.showSnap(null);
      this.callbacks.onCustomChange(el.id, {
        x: el.x,
        y: el.y,
        w: el.w,
        h: el.h,
        points: el.points,
        startBinding: el.startBinding,
        endBinding: el.endBinding,
      });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  private editCustomText(el: CustomElement): void {
    const stageRect = this.stage.getBoundingClientRect();
    const screenX = stageRect.left + this.viewport.panX + el.x * this.viewport.zoom;
    const screenY = stageRect.top + this.viewport.panY + el.y * this.viewport.zoom;
    this.openTextEditor(el.text ?? "", screenX, screenY, (value) => {
      this.callbacks.onGestureStart();
      el.text = value;
      this.redrawCustom(el.id);
      this.callbacks.onCustomChange(el.id, { text: value });
    });
  }

  private openTextEditor(initial: string, screenX: number, screenY: number, commit: (value: string) => void): void {
    this.closeTextEditor(false);
    const editor = document.createElement("textarea");
    editor.className = "ob-bone-text-editor";
    editor.value = initial;
    editor.style.left = `${screenX}px`;
    editor.style.top = `${screenY}px`;
    document.body.appendChild(editor);
    editor.focus();
    editor.select();
    this.textEditor = editor;

    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      const value = editor.value.trim();
      editor.remove();
      this.textEditor = null;
      this.textEditorDiscard = null;
      if (save && value) commit(value);
    };
    this.textEditorDiscard = () => finish(false);
    editor.addEventListener("blur", () => finish(true));
    editor.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        finish(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    });
  }

  private closeTextEditor(_save: boolean): void {
    this.textEditorDiscard?.();
    if (this.textEditor) {
      this.textEditor.remove();
      this.textEditor = null;
    }
    this.textEditorDiscard = null;
  }

  // ------------------------------------------------------------------- cards

  private createPath(line: LayoutLine): SVGPathElement {
    const path = document.createElementNS(SVG_NS, "path");
    const { x1, y1, x2, y2, style } = line;
    const d =
      style.kind === "wikilink"
        ? `M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`
        : `M ${x1} ${y1} L ${x2} ${y2}`;
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", style.color);
    path.setAttribute("stroke-width", String(style.width));
    if ("dash" in style) path.setAttribute("stroke-dasharray", style.dash);
    if ("arrow" in style) path.setAttribute("marker-end", "url(#ob-bone-arrow)");
    return path;
  }

  /**
   * Fit the artwork's name into its (adjustable) label box. The title and
   * subtitle start at their configured sizes and are reduced together until
   * the stack fits inside the box height; no line is clipped or covered.
   */
  private fitHeadingLabel(card: HTMLElement): void {
    const label = card.querySelector<HTMLElement>(".ob-bone-heading-label");
    if (!label) return;
    const title = label.querySelector<HTMLElement>(".ob-bone-heading-title");
    const sub = label.querySelector<HTMLElement>(".ob-bone-heading-sub");
    const baseFontSize = parseFloat(label.dataset.baseFontSize ?? "16") || 16;
    const subRatio = 0.625; // subtitle is ~10px when the title is 16px
    const minFont = 6;
    // Start from the configured size; `applyStyle` may have already set inline
    // font sizes, so explicitly reset to the base before measuring.
    let titleSize = baseFontSize;
    let subSize = Math.max(minFont, Math.round(baseFontSize * subRatio * 10) / 10);
    const write = () => {
      if (title) title.style.fontSize = `${titleSize}px`;
      if (sub) {
        sub.style.fontSize = `${subSize}px`;
        sub.style.display = subSize >= minFont ? "" : "none";
      }
    };
    write();
    // scrollHeight exceeds clientHeight only when content is actually clipped
    // or overflowing. Shrink in small steps until everything is visible.
    let guard = 0;
    while (
      label.scrollHeight > label.clientHeight + 1 &&
      titleSize > minFont &&
      guard++ < 40
    ) {
      titleSize = Math.max(minFont, titleSize - 0.5);
      subSize = Math.max(minFont, Math.round(titleSize * subRatio * 10) / 10);
      write();
    }
  }

  /** Re-fit every rendered heading label (called after nodes are mounted). */
  private fitAllHeadingLabels(): void {
    for (const node of this.model.nodes) {
      if (node.kind !== "heading" || !this.model.headingLogo) continue;
      const card = this.nodeEls.get(node.id);
      if (card) this.fitHeadingLabel(card);
    }
  }

  private createNode(node: LayoutNode): HTMLElement {
    if (node.kind === "timeline") {
      const tick = document.createElement("div");
      tick.className = "ob-bone-spine-tick";
      tick.textContent = node.label;
      tick.style.left = `${node.x}px`;
      tick.style.top = `${node.y}px`;
      tick.dataset.nodeId = node.id;
      return tick;
    }

    const isHeading = node.kind === "heading";
    const isFilter = node.kind === "title";
    const card = document.createElement("div");
    card.className = isHeading
      ? "ob-bone-heading ob-bone-heading-fixed"
      : isFilter
        ? "ob-bone-card is-title is-filter ob-bone-draggable"
        : "ob-bone-card ob-bone-draggable";
    card.style.left = `${node.x}px`;
    card.style.top = `${node.y}px`;
    card.style.width = `${node.w}px`;
    card.style.height = `${node.h}px`;
    card.dataset.nodeId = node.id;
    if (node.theme) {
      card.style.setProperty("--ob-bone-accent", node.theme.border);
      card.style.setProperty("--ob-bone-bg", node.theme.bg);
      card.style.setProperty("--ob-bone-text", node.theme.text);
    }
    if (node.cardStyle?.opacity) card.style.opacity = String(node.cardStyle.opacity / 100);
    if (node.cardStyle?.strokeWidth) card.style.borderWidth = `${node.cardStyle.strokeWidth}px`;

    if (isHeading) {
      const logoKind = this.model.headingLogo;
      if (logoKind) {
        const logo = HEADING_LOGOS[logoKind];
        const image = document.createElement("img");
        image.className = "ob-bone-heading-logo";
        image.src = logo.dataUri;
        image.alt = "";
        image.draggable = false;
        card.appendChild(image);

        // Keep the diagram name inside the artwork. The rectangle is
        // adjustable (cardStyles.heading.labelRect) so a long name can be
        // given more room without ever spilling outside the SVG.
        const rect = resolveLabelRect(logo.label, node.cardStyle?.labelRect);
        const label = document.createElement("div");
        label.className = "ob-bone-heading-label";
        label.dataset.baseFontSize = String(node.cardStyle?.fontSize ?? 16);
        label.style.left = `${rect.x * 100}%`;
        label.style.top = `${rect.y * 100}%`;
        label.style.width = `${rect.w * 100}%`;
        label.style.height = `${rect.h * 100}%`;
        const title = document.createElement("div");
        title.className = "ob-bone-heading-title";
        title.textContent = node.label;
        const summary = document.createElement("div");
        summary.className = "ob-bone-heading-sub";
        summary.textContent = node.summary ?? "";
        label.append(title, summary);
        card.appendChild(label);
      } else {
        const title = document.createElement("div");
        title.className = "ob-bone-heading-title";
        title.textContent = node.label;
        card.appendChild(title);
      }
    } else if (isFilter) {
      const badge = document.createElement("div");
      badge.className = "ob-bone-filter-badge";
      badge.textContent = "筛选条件";
      const title = document.createElement("div");
      title.className = "ob-bone-card-title";
      title.textContent = node.label;
      const summary = document.createElement("div");
      summary.className = "ob-bone-card-summary";
      summary.textContent = node.summary ?? "";
      card.append(badge, title, summary);
    } else {
      const titleText = node.summary ? `${node.label} - ${node.summary}` : node.label;
      const title = document.createElement("div");
      title.className = "ob-bone-item-title";
      title.textContent = titleText;
      title.title = titleText;
      card.append(title);

      if (node.sourceNoteId) {
        const path = node.sourceNoteId;
        const link = document.createElement("a");
        link.className = "ob-bone-item-link internal-link";
        link.textContent = path.replace(/\.md$/i, "");
        link.title = path;
        link.setAttribute("data-href", path);
        link.setAttribute("href", path);
        link.addEventListener("mousedown", (event) => event.stopPropagation());
        link.addEventListener("dblclick", (event) => event.stopPropagation());
        link.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.callbacks.onNodeClick(path);
        });
        link.addEventListener("mouseover", (event) => {
          this.callbacks.onLinkHover(event, path, link);
        });
        card.append(link);
      }
    }

    // Font size must be applied after the text children exist, otherwise their
    // own CSS rules win over the inherited size.
    if (node.cardStyle?.fontSize) {
      const size = `${node.cardStyle.fontSize}px`;
      card.style.fontSize = size;
      card.querySelectorAll<HTMLElement>(
        ".ob-bone-item-title, .ob-bone-card-title, .ob-bone-card-summary",
      ).forEach((child) => (child.style.fontSize = size));
      // Heading uses fitHeadingLabel() to keep title + subtitle proportional
      // and inside the adjustable box; only seed the base size here.
      const headingLabel = card.querySelector<HTMLElement>(".ob-bone-heading-label");
      if (headingLabel) headingLabel.dataset.baseFontSize = String(node.cardStyle.fontSize);
    }
    if (node.cardStyle?.fontFamily) {
      // Custom fonts must reach the heading label too: it is absolutely
      // positioned inside the artwork, not part of the normal card flow.
      card.style.setProperty("--ob-bone-font", node.cardStyle.fontFamily);
      card.querySelectorAll<HTMLElement>(
        ".ob-bone-item-title, .ob-bone-card-title, .ob-bone-card-summary, .ob-bone-heading-title, .ob-bone-heading-sub",
      ).forEach((child) => (child.style.fontFamily = node.cardStyle!.fontFamily!));
    }

    card.addEventListener("mousedown", (event) => {
      if (event.button !== 0) return;
      if (this.tool === "eraser") return; // stage eraser drag handles it
      if (this.tool !== "select") return; // drawing tools work over cards
      event.stopPropagation();
      this.select(node.id, event.shiftKey);
      // The structure-start artwork is anchored to the spine: it can be
      // selected and resized, but never dragged away from that anchor.
      if (node.kind === "heading") return;
      this.startElementDrag(event, node.id, node, card, null);
    });
    card.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      // The pending single-click edit timer must not fire after a double click.
      if (this.clickTimer !== null) {
        window.clearTimeout(this.clickTimer);
        this.clickTimer = null;
      }
      // Double click opens the corresponding document. Cards without a source
      // note (fish head / filter cards) fall back to inline text editing.
      if (node.sourceNoteId && this.nodeJump) {
        this.callbacks.onNodeClick(node.sourceNoteId);
      } else {
        this.startEdit(node, card);
      }
    });
    card.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (!this.selection.has(node.id)) this.select(node.id, false);
      this.callbacks.onContextMenu(event, [...this.selection]);
    });
    return card;
  }

  /**
   * Free-form connectors attached to the objects being dragged.
   *  - `bound` carry an explicit AnchorBinding to one of the objects; their
   *    endpoints are recomputed by reflowCustom(), so they stay glued.
   *  - `loose` have no binding but sit on / near a dragged card or bone
   *    segment; they are translated with the gesture so they stay connected.
   */
  private attachedConnectors(
    objectIds: Set<string>,
    segments: Array<{ a: Point; b: Point }> = [],
  ): { bound: CustomElement[]; loose: CustomElement[] } {
    const rects: Rect[] = [];
    for (const id of objectIds) {
      const rect = this.rectOfNode(id) ?? this.rectOfCustom(id);
      if (rect) rects.push(rect);
    }
    const bound: CustomElement[] = [];
    const loose: CustomElement[] = [];
    const nearRect = (p: Point): boolean =>
      rects.some(
        (rect) =>
          p.x >= rect.x - 22 && p.x <= rect.x + rect.w + 22 &&
          p.y >= rect.y - 22 && p.y <= rect.y + rect.h + 22,
      );
    const nearSegment = (p: Point): boolean =>
      segments.some(({ a, b }) => distToSegment(p, a, b) < 22);
    // A binding to a structural line counts as touching the object when either
    // end of that line is one of the dragged nodes (card↔bone, bone↔spine).
    const bindingTouches = (binding?: AnchorBinding): boolean => {
      if (!binding) return false;
      if (objectIds.has(binding.nodeId)) return true;
      const line = this.model.lines.find((entry) => entry.id === binding.nodeId);
      return Boolean(line && (objectIds.has(line.from) || objectIds.has(line.to)));
    };
    for (const el of this.custom) {
      if (el.type !== "arrow" && el.type !== "line") continue;
      if (objectIds.has(el.id)) continue;
      if (el.startBinding || el.endBinding) {
        if (bindingTouches(el.startBinding) || bindingTouches(el.endBinding)) bound.push(el);
        continue;
      }
      const { p0, p1 } = this.customEndpoints(el);
      if (nearRect(p0) || nearRect(p1) || nearSegment(p0) || nearSegment(p1)) loose.push(el);
    }
    return { bound, loose };
  }

  /**
   * Collect everything that must follow a drag: the current multi-selection,
   * members of an inserted .excalidrawlib group, children of a container, and
   * any connector attached to those objects.
   */
  private dragTargets(primaryId: string): DragTargets {
    const ids = new Set<string>(
      this.selection.size > 1 && this.selection.has(primaryId) ? [...this.selection] : [primaryId],
    );
    for (const id of [...ids]) {
      const el = this.custom.find((entry) => entry.id === id);
      if (!el) continue;
      if (el.groupId) {
        for (const other of this.custom) if (other.groupId === el.groupId) ids.add(other.id);
      }
      for (const childId of el.children ?? []) ids.add(childId);
    }
    // Connectors glued (or visually attached) to the dragged cards / shapes
    // must follow the gesture so nothing detaches.
    const { bound, loose } = this.attachedConnectors(ids);
    for (const el of loose) ids.add(el.id);
    const nodeOrigins = new Map<string, Point>();
    const customOrigins = new Map<string, Point>();
    for (const id of ids) {
      // The anchored artwork never follows a group drag or an arrow-key nudge.
      if (id === "heading") continue;
      if (this.nodeEls.has(id)) {
        const rect = this.rectOfNode(id);
        if (rect) nodeOrigins.set(id, { x: rect.x, y: rect.y });
        continue;
      }
      const el = this.custom.find((entry) => entry.id === id);
      if (el) customOrigins.set(id, { x: el.x, y: el.y });
    }
    return {
      nodeOrigins,
      customOrigins,
      attachedBound: new Set(bound.map((el) => el.id)),
    };
  }

  /**
   * Drag a whole big bone ("大刺"). Every node on that bone (spine anchor,
   * tip anchor, time tick, filter card and note cards) moves by the same
   * delta, and every line endpoint follows the delta of the node it is
   * attached to. Bound connectors are reflowed, loose ones sitting on the
   * bone are translated, so nothing detaches.
   *
   * Persistence reuses `positions`: anchors and ticks are layout nodes too,
   * so storing their coordinates keeps the bone, its short item connectors,
   * the evolution arrow and bound arrows in exactly the same shape on reopen.
   */
  private startBoneDrag(event: MouseEvent, index: number): void {
    const startX = event.clientX;
    const startY = event.clientY;
    const scale = this.viewport.zoom;
    const boneNodes = this.model.nodes.filter((node) => node.boneIndex === index);
    if (!boneNodes.length) return;
    const boneIds = new Set(boneNodes.map((node) => node.id));
    const nodeOrigins = boneNodes.map((node) => ({ node, x: node.x, y: node.y }));
    const lineOrigins = this.model.lines.map((line) => ({
      line,
      x1: line.x1,
      y1: line.y1,
      x2: line.x2,
      y2: line.y2,
    }));
    const boneSegments = this.model.lines
      .filter((line) => line.id === `line:bone:${index}`)
      .map((line) => {
        const { x1, y1, x2, y2 } = this.lineEndpoints(line);
        return { a: { x: x1, y: y1 }, b: { x: x2, y: y2 } };
      });
    const attached = this.attachedConnectors(boneIds, boneSegments);
    const looseOrigins = attached.loose.map((el) => ({ el, x: el.x, y: el.y }));
    let dx = 0;
    let dy = 0;
    let moved = false;
    this.boneLineEls.get(index)?.classList.add("is-bone-dragging");

    const onMove = (moveEvent: MouseEvent) => {
      dx = (moveEvent.clientX - startX) / scale;
      // Big bones slide ALONG the spine only. A vertical component would pull
      // the root off the main bone and break both the glue and the parallel
      // fishbone shape, so it is deliberately ignored.
      dy = 0;
      if (Math.abs(dx) > 2 && !moved) {
        moved = true;
        this.callbacks.onGestureStart();
      }
      // Keep the model coordinates in sync: resolveBinding() / snapPoints()
      // read anchors straight from nodeById, so bound arrows follow the bone.
      for (const entry of nodeOrigins) {
        entry.node.x = entry.x + dx;
        entry.node.y = entry.y + dy;
        const el = this.nodeEls.get(entry.node.id);
        if (el) {
          el.style.left = `${entry.node.x}px`;
          el.style.top = `${entry.node.y}px`;
        }
      }
      for (const entry of lineOrigins) {
        const from = boneIds.has(entry.line.from) ? { dx, dy } : { dx: 0, dy: 0 };
        const to = boneIds.has(entry.line.to) ? { dx, dy } : { dx: 0, dy: 0 };
        entry.line.x1 = entry.x1 + from.dx;
        entry.line.y1 = entry.y1 + from.dy;
        entry.line.x2 = entry.x2 + to.dx;
        entry.line.y2 = entry.y2 + to.dy;
      }
      // Slide the root's spine-ratio binding with the anchor so the visible
      // root follows the gesture instead of staying at the old spine point.
      const spine = this.model.lines.find((line) => line.id === "line:spine");
      const boneLine = this.model.lines.find((line) => line.id === `line:bone:${index}`);
      const boneAnchor = this.nodeById.get(`spine:bone:${index}`);
      if (spine && boneLine?.startBinding && boneAnchor) {
        const { x1, x2 } = this.lineEndpoints(spine);
        boneLine.startBinding.t = clamp((boneAnchor.x - x1) / (x2 - x1 || 1), 0, 1);
      }
      for (const entry of looseOrigins) {
        entry.el.x = entry.x + dx;
        entry.el.y = entry.y + dy;
        this.redrawCustom(entry.el.id);
      }
      this.syncLines();
      this.reflowCustom();
      this.drawHandles();
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      this.boneLineEls.get(index)?.classList.remove("is-bone-dragging");
      if (!moved) return;
      this.callbacks.onNodesMove(
        nodeOrigins.map((entry) => ({
          id: entry.node.id,
          x: Math.round(entry.node.x),
          y: Math.round(entry.node.y),
        })),
      );
      const changes: Array<{ id: string; changes: Partial<CustomElement> }> = [];
      for (const entry of looseOrigins) {
        changes.push({ id: entry.el.id, changes: { x: entry.el.x, y: entry.el.y } });
      }
      for (const el of attached.bound) {
        changes.push({
          id: el.id,
          changes: { x: el.x, y: el.y, w: el.w, h: el.h, points: el.points },
        });
      }
      if (changes.length) this.callbacks.onCustomChangeMany(changes);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  private startElementDrag(
    event: MouseEvent,
    primaryId: string,
    node: LayoutNode | null,
    card: HTMLElement | null,
    customEl: CustomElement | null,
  ): void {
    if ((event.target as HTMLElement).isContentEditable) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = card ? parseFloat(card.style.left) : customEl?.x ?? 0;
    const originY = card ? parseFloat(card.style.top) : customEl?.y ?? 0;
    const bone = node ? this.boneGeometry(node.boneIndex) : null;
    const side0 =
      bone && node ? sideOf(bone, { x: originX + node.w / 2, y: originY + node.h / 2 }) : 0;
    const targets = this.dragTargets(primaryId);
    const isConnector = customEl?.type === "arrow" || customEl?.type === "line";
    // Dragging a bound connector away on its own detaches it (Excalidraw
    // behaviour). Dragging a whole selection that also contains the bound
    // target keeps the glue, so the connector follows the cards instead.
    const boundTargetInDrag =
      (customEl?.startBinding &&
        (targets.nodeOrigins.has(customEl.startBinding.nodeId) ||
          targets.customOrigins.has(customEl.startBinding.nodeId))) ||
      (customEl?.endBinding &&
        (targets.nodeOrigins.has(customEl.endBinding.nodeId) ||
          targets.customOrigins.has(customEl.endBinding.nodeId)));
    const detachOnDrag = Boolean(
      isConnector && (customEl?.startBinding || customEl?.endBinding) && !boundTargetInDrag,
    );
    let moved = false;
    card?.addClass("is-dragging");

    const onMove = (moveEvent: MouseEvent) => {
      const scale = this.viewport.zoom;
      const dx = (moveEvent.clientX - startX) / scale;
      const dy = (moveEvent.clientY - startY) / scale;
      if (Math.abs(dx) + Math.abs(dy) > 2) {
        if (!moved) {
          moved = true;
          this.callbacks.onGestureStart();
        }
        if (detachOnDrag) {
          customEl!.startBinding = undefined;
          customEl!.endBinding = undefined;
        }
      }
      for (const [id, origin] of targets.nodeOrigins) {
        const el = this.nodeEls.get(id);
        if (!el) continue;
        let nextX = origin.x + dx;
        let nextY = origin.y + dy;
        if (id === primaryId && bone && side0 !== 0 && node) {
          const center = { x: nextX + node.w / 2, y: nextY + node.h / 2 };
          if (sideOf(bone, center) !== side0) {
            const projection = projectOnBone(bone, center);
            const nx = -(bone.ty - bone.sy);
            const ny = bone.tx - bone.sx;
            const length = Math.hypot(nx, ny) || 1;
            const epsilon = 10;
            const clamped = {
              x: projection.x + (side0 * epsilon * nx) / length,
              y: projection.y + (side0 * epsilon * ny) / length,
            };
            nextX = clamped.x - node.w / 2;
            nextY = clamped.y - node.h / 2;
          }
        }
        el.style.left = `${nextX}px`;
        el.style.top = `${nextY}px`;
      }
      for (const [id, origin] of targets.customOrigins) {
        const el = this.custom.find((entry) => entry.id === id);
        if (!el) continue;
        el.x = origin.x + dx;
        el.y = origin.y + dy;
        if (targets.customOrigins.size === 1 && el.type === "text") {
          const snap = this.nearestSnap(el.x + el.w / 2, el.y + el.h / 2, 20, new Set([el.id]));
          this.showSnap(snap);
          if (snap) {
            el.x = snap.x - el.w / 2;
            el.y = snap.y - el.h / 2;
          }
        }
        this.redrawCustom(id);
      }
      if (targets.nodeOrigins.size > 0) this.syncLines();
      this.reflowCustom();
      this.drawHandles();
    };

    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      this.showSnap(null);
      card?.removeClass("is-dragging");
      if (moved) {
        const nodeMoves = [...targets.nodeOrigins.keys()].map((id) => ({
          id,
          x: parseFloat(this.nodeEls.get(id)?.style.left ?? "0"),
          y: parseFloat(this.nodeEls.get(id)?.style.top ?? "0"),
        }));
        if (nodeMoves.length) this.callbacks.onNodesMove(nodeMoves);

        const customChanges: Array<{ id: string; changes: Partial<CustomElement> }> = [];
        for (const id of targets.customOrigins.keys()) {
          const el = this.custom.find((entry) => entry.id === id);
          if (el) {
            // Include points / w / h: reflowCustom() rewrites them for bound
            // connectors, and dropping those values would break the glue on
            // the next full reload.
            customChanges.push({
              id,
              changes: {
                x: el.x,
                y: el.y,
                w: el.w,
                h: el.h,
                points: el.points,
                startBinding: el.startBinding,
                endBinding: el.endBinding,
              },
            });
          }
        }
        // Bound connectors outside the dragged set were reflowed to follow
        // the moved cards; persist their recomputed endpoints too.
        for (const id of targets.attachedBound) {
          if (targets.customOrigins.has(id)) continue;
          const el = this.custom.find((entry) => entry.id === id);
          if (el) {
            customChanges.push({
              id,
              changes: { x: el.x, y: el.y, w: el.w, h: el.h, points: el.points },
            });
          }
        }
        if (customChanges.length) this.callbacks.onCustomChangeMany(customChanges);

        const rect =
          card && node
            ? { x: parseFloat(card.style.left), y: parseFloat(card.style.top), w: node.w, h: node.h }
            : customEl
              ? { x: customEl.x, y: customEl.y, w: customEl.w, h: customEl.h }
              : null;
        if (rect && (node?.kind === "item" || node?.kind === "title" || customEl)) {
          this.syncGroupOf(primaryId, rect);
        }
        this.persistBoundCustom();
      } else {
        // A click without dragging edits the card in place. Resizing is done
        // through the corner handles drawn for the selected element; opening
        // the document is reserved for a double click.
        if (this.clickTimer !== null) window.clearTimeout(this.clickTimer);
        this.clickTimer = window.setTimeout(() => {
          this.clickTimer = null;
          if (this.selection.size === 1 && this.selection.has(primaryId)) {
            if (customEl) this.editCustomText(customEl);
            else if (node && card) this.startEdit(node, card);
          }
        }, 180);
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  /** Add the card to the container it was dropped on, or detach it when moved out. */
  private syncGroupOf(nodeId: string, rect: Rect): void {
    const center = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
    const containers = this.custom.filter(
      (el) => (el.type === "rectangle" || el.type === "diamond") && el.id !== nodeId,
    );
    const target = containers
      .filter((el) =>
        el.type === "diamond" ? insideDiamond({ x: el.x, y: el.y, w: el.w, h: el.h }, center)
          : insideRect({ x: el.x, y: el.y, w: el.w, h: el.h }, center),
      )
      .sort((a, b) => a.w * a.h - b.w * b.h)[0];

    const changes: Array<{ id: string; changes: Partial<CustomElement> }> = [];
    for (const container of containers) {
      const children = container.children ?? [];
      const isChild = children.includes(nodeId);
      if (container.id === target?.id && !isChild) {
        changes.push({ id: container.id, changes: { children: [...children, nodeId] } });
      } else if (container.id !== target?.id && isChild) {
        changes.push({
          id: container.id,
          changes: { children: children.filter((id) => id !== nodeId) },
        });
      }
    }
    if (changes.length) {
      this.callbacks.onCustomChangeMany(changes);
      for (const change of changes) this.redrawCustom(change.id);
    }
  }

  private persistBoundCustom(): void {
    const changes: Array<{ id: string; changes: Partial<CustomElement> }> = [];
    for (const el of this.custom) {
      if (!el.startBinding && !el.endBinding) continue;
      changes.push({
        id: el.id,
        changes: { x: el.x, y: el.y, w: el.w, h: el.h, points: el.points },
      });
    }
    if (changes.length) this.callbacks.onCustomChangeMany(changes);
  }

  private startEdit(node: LayoutNode, card: HTMLElement): void {
    const isItem = node.kind === "item";
    const titleEl = card.querySelector<HTMLElement>(
      isItem ? ".ob-bone-item-title" : ".ob-bone-card-title, .ob-bone-heading-title",
    );
    const summaryEl = isItem
      ? null
      : card.querySelector<HTMLElement>(".ob-bone-card-summary, .ob-bone-heading-sub");
    const targets = [titleEl, summaryEl].filter((el): el is HTMLElement => Boolean(el));
    if (targets.length === 0) return;
    const original = targets.map((el) => el.textContent ?? "");
    targets.forEach((el) => {
      el.contentEditable = "true";
      el.addClass("is-editing");
    });
    card.addClass("is-editing");
    targets[0]?.focus();

    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      targets.forEach((el) => {
        el.contentEditable = "false";
        el.removeClass("is-editing");
      });
      card.removeClass("is-editing");
      const label = targets[0]?.textContent ?? original[0];
      const summary = summaryEl ? (summaryEl.textContent ?? "") : (original[1] ?? "");
      if (label !== original[0] || (summaryEl && summary !== original[1])) {
        this.callbacks.onNodeEdit(node.id, label, summary);
      }
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape") {
        targets.forEach((el, index) => (el.textContent = original[index]));
        commit();
      }
    };
    document.addEventListener("keydown", onKey);
    window.setTimeout(() => {
      targets[0]?.addEventListener("blur", commit, { once: true });
    }, 0);
  }

  // ------------------------------------------------------------------ stage

  private toWorld(clientX: number, clientY: number): Point {
    const rect = this.stage.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.viewport.panX) / this.viewport.zoom,
      y: (clientY - rect.top - this.viewport.panY) / this.viewport.zoom,
    };
  }

  private hitTest(p: Point): string | null {
    for (let index = this.custom.length - 1; index >= 0; index -= 1) {
      const el = this.custom[index];
      if (el.type === "arrow" || el.type === "line" || el.points) {
        const { p0, p1 } = this.customEndpoints(el);
        if (distToSegment(p, p0, p1) <= 10) return el.id;
      } else if (el.type === "diamond") {
        if (insideDiamond({ x: el.x, y: el.y, w: el.w, h: el.h }, p)) return el.id;
      } else if (
        insideRect({ x: el.x, y: el.y, w: Math.max(el.w, 24), h: Math.max(el.h, 20) }, p)
      ) {
        return el.id;
      }
    }
    for (let index = this.model.nodes.length - 1; index >= 0; index -= 1) {
      const node = this.model.nodes[index];
      if (node.kind === "anchor" || node.kind === "timeline" || !this.nodeEls.has(node.id)) continue;
      const rect = this.rectOfNode(node.id);
      if (rect && insideRect(rect, p)) return node.id;
    }
    return null;
  }

  private selectInRect(rect: Rect, additive: boolean): void {
    const ids = new Set(additive ? this.selection : []);
    for (const node of this.model.nodes) {
      if (node.kind === "anchor" || node.kind === "timeline" || !this.nodeEls.has(node.id)) continue;
      const r = this.rectOfNode(node.id);
      if (r && intersects(r, rect)) ids.add(node.id);
    }
    for (const el of this.custom) {
      if (intersects(this.customBoundingRect(el), rect)) ids.add(el.id);
    }
    this.selection = ids;
    this.markSelection();
  }

  private bindStageEvents(): void {
    const stage = this.stage;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = stage.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const old = this.viewport.zoom;
      const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1;
      const next = Math.min(3, Math.max(0.25, old * factor));
      const worldX = (mouseX - this.viewport.panX) / old;
      const worldY = (mouseY - this.viewport.panY) / old;
      this.viewport.zoom = next;
      this.viewport.panX = mouseX - worldX * next;
      this.viewport.panY = mouseY - worldY * next;
      this.applyViewport();
      this.callbacks.onViewportChange(next, this.viewport.panX, this.viewport.panY);
    };
    stage.addEventListener("wheel", onWheel, { passive: false });

    const onStageMove = (event: MouseEvent) => {
      this.lastPointerWorld = this.toWorld(event.clientX, event.clientY);
      this.pointerTracked = true;
      if (this.stampGhost) {
        const rect = stage.getBoundingClientRect();
        this.stampGhost.setCssProps({ display: "flex" });
        this.stampGhost.style.left = `${event.clientX - rect.left}px`;
        this.stampGhost.style.top = `${event.clientY - rect.top}px`;
      }
    };
    stage.addEventListener("mousemove", onStageMove);

    const startPan = (event: MouseEvent) => {
      const startX = event.clientX;
      const startY = event.clientY;
      const originPanX = this.viewport.panX;
      const originPanY = this.viewport.panY;
      stage.addClass("is-panning");
      const onMove = (moveEvent: MouseEvent) => {
        this.viewport.panX = originPanX + (moveEvent.clientX - startX);
        this.viewport.panY = originPanY + (moveEvent.clientY - startY);
        this.applyViewport();
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        stage.removeClass("is-panning");
        this.callbacks.onViewportChange(this.viewport.zoom, this.viewport.panX, this.viewport.panY);
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    };

    const onStageMouseDown = (event: MouseEvent) => {
      if (event.button === 2) return; // context menu handles right click
      // Library stamp: the next left click drops the chosen item at that point.
      if (event.button === 0 && this.stampSpec) {
        event.preventDefault();
        event.stopPropagation();
        const at = this.toWorld(event.clientX, event.clientY);
        const spec = this.stampSpec;
        this.setStamp(null);
        this.callbacks.onStampPlace(spec, at);
        return;
      }
      const panning = event.button === 1 || this.spaceDown || this.tool === "pan";
      if (panning) {
        event.preventDefault();
        startPan(event);
        return;
      }
      if (event.button !== 0) return;
      const start = this.toWorld(event.clientX, event.clientY);
      const tool = this.tool;

      if (tool === "eraser") {
        event.preventDefault();
        const erased = new Set<string>();
        const eraseAt = (p: Point) => {
          const hit = this.hitTest(p);
          if (!hit || erased.has(hit)) return;
          erased.add(hit);
          this.nodeEls.get(hit)?.addClass("is-erasing");
          this.customEls.get(hit)?.addClass("is-erasing");
        };
        eraseAt(start);
        const onEraseMove = (moveEvent: MouseEvent) => eraseAt(this.toWorld(moveEvent.clientX, moveEvent.clientY));
        const onEraseUp = () => {
          document.removeEventListener("mousemove", onEraseMove);
          document.removeEventListener("mouseup", onEraseUp);
          for (const id of erased) {
            this.nodeEls.get(id)?.removeClass("is-erasing");
            this.customEls.get(id)?.removeClass("is-erasing");
          }
          if (erased.size) this.callbacks.onDeleteMany([...erased]);
        };
        document.addEventListener("mousemove", onEraseMove);
        document.addEventListener("mouseup", onEraseUp);
        return;
      }

      const drawable =
        tool === "rectangle" || tool === "ellipse" || tool === "diamond" ||
        tool === "arrow" || tool === "line" || tool === "text";
      if (drawable) {
        event.preventDefault();
        const preview = document.createElementNS(SVG_NS, "path");
        preview.setAttribute("fill", tool === "text" ? "none" : "rgba(99,102,241,0.08)");
        preview.setAttribute("stroke", "#6366f1");
        preview.setAttribute("stroke-width", "2");
        preview.setAttribute("stroke-dasharray", "4,3");
        preview.setAttribute("pointer-events", "none");
        this.customLayer.appendChild(preview);
        this.drawing = { startX: start.x, startY: start.y, preview };
        if (tool === "arrow" || tool === "line") this.showSnap(this.nearestSnap(start.x, start.y));

        const onDrawMove = (moveEvent: MouseEvent) => {
          const current = this.toWorld(moveEvent.clientX, moveEvent.clientY);
          const x = Math.min(start.x, current.x);
          const y = Math.min(start.y, current.y);
          const w = Math.abs(current.x - start.x);
          const h = Math.abs(current.y - start.y);
          if (tool === "arrow" || tool === "line") {
            const snapped = this.nearestSnap(current.x, current.y);
            this.showSnap(snapped);
            const end = snapped ?? current;
            preview.setAttribute("d", sketchLine(start.x, start.y, end.x, end.y, "preview", 0));
          } else if (tool === "ellipse") {
            preview.setAttribute("d", sketchEllipse(x, y, w, h, "preview"));
          } else if (tool === "text") {
            preview.setAttribute("d", sketchRect(start.x, start.y, 160, 24, "preview"));
          } else {
            preview.setAttribute("d", sketchRect(x, y, w, h, "preview"));
          }
        };
        const onDrawUp = (upEvent: MouseEvent) => {
          document.removeEventListener("mousemove", onDrawMove);
          document.removeEventListener("mouseup", onDrawUp);
          preview.remove();
          this.drawing = null;
          this.showSnap(null);
          const current = this.toWorld(upEvent.clientX, upEvent.clientY);
          const x = Math.min(start.x, current.x);
          const y = Math.min(start.y, current.y);
          const w = Math.abs(current.x - start.x);
          const h = Math.abs(current.y - start.y);
          const defaults = this.drawDefaults;
          if (tool === "text") {
            this.editNewText(start.x, start.y, (text) => {
              this.callbacks.onCustomAdd({
                id: `custom-${Date.now()}`,
                type: "text",
                x: start.x,
                y: start.y,
                w: Math.max(80, text.length * 12),
                h: 24,
                text,
                color: defaults.color,
                strokeWidth: defaults.strokeWidth,
                strokeStyle: defaults.strokeStyle,
                opacity: defaults.opacity,
              });
            });
          } else if (tool === "arrow" || tool === "line") {
            const snappedStart = this.nearestSnap(start.x, start.y);
            const snappedEnd = this.nearestSnap(current.x, current.y);
            const p0 = snappedStart ?? start;
            const p1 = snappedEnd ?? current;
            if (Math.hypot(p1.x - p0.x, p1.y - p0.y) > 6) {
              this.callbacks.onCustomAdd({
                id: `custom-${Date.now()}`,
                type: tool,
                x: Math.min(p0.x, p1.x),
                y: Math.min(p0.y, p1.y),
                w: Math.abs(p1.x - p0.x),
                h: Math.abs(p1.y - p0.y),
                color: defaults.color,
                fill: "transparent",
                strokeWidth: defaults.strokeWidth,
                strokeStyle: defaults.strokeStyle,
                opacity: defaults.opacity,
                points: [
                  [Math.round(p0.x - Math.min(p0.x, p1.x)), Math.round(p0.y - Math.min(p0.y, p1.y))],
                  [Math.round(p1.x - Math.min(p0.x, p1.x)), Math.round(p1.y - Math.min(p0.y, p1.y))],
                ],
                startBinding: snappedStart?.binding,
                endBinding: snappedEnd?.binding,
              });
            }
          } else if (w > 4 || h > 4) {
            const contained = this.containedIds({ x, y, w, h });
            this.callbacks.onCustomAdd({
              id: `custom-${Date.now()}`,
              type: tool,
              x,
              y,
              w: Math.round(w),
              h: Math.round(h),
              color: defaults.color,
              fill: defaults.fill,
              strokeWidth: defaults.strokeWidth,
              strokeStyle: defaults.strokeStyle,
              opacity: defaults.opacity,
              children: tool === "rectangle" || tool === "diamond" ? contained : undefined,
            });
          }
          this.callbacks.onToolChange("select");
          this.setTool("select");
        };
        document.addEventListener("mousemove", onDrawMove);
        document.addEventListener("mouseup", onDrawUp);
        return;
      }

      // Select tool on empty space: marquee (Shift keeps the old selection).
      const stageRect = stage.getBoundingClientRect();
      const originScreen = { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top };
      const additive = event.shiftKey;
      let moved = false;
      this.marquee?.remove();
      const box = document.createElement("div");
      box.className = "ob-bone-marquee";
      stage.appendChild(box);
      this.marquee = box;
      const onMarqueeMove = (moveEvent: MouseEvent) => {
        const currentScreen = {
          x: moveEvent.clientX - stageRect.left,
          y: moveEvent.clientY - stageRect.top,
        };
        const dx = currentScreen.x - originScreen.x;
        const dy = currentScreen.y - originScreen.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
        box.style.left = `${Math.min(originScreen.x, currentScreen.x)}px`;
        box.style.top = `${Math.min(originScreen.y, currentScreen.y)}px`;
        box.style.width = `${Math.abs(dx)}px`;
        box.style.height = `${Math.abs(dy)}px`;
      };
      const onMarqueeUp = (upEvent: MouseEvent) => {
        document.removeEventListener("mousemove", onMarqueeMove);
        document.removeEventListener("mouseup", onMarqueeUp);
        box.remove();
        this.marquee = null;
        if (moved) {
          const end = this.toWorld(upEvent.clientX, upEvent.clientY);
          this.selectInRect(
            {
              x: Math.min(start.x, end.x),
              y: Math.min(start.y, end.y),
              w: Math.abs(end.x - start.x),
              h: Math.abs(end.y - start.y),
            },
            additive,
          );
        } else if (!additive) {
          this.selection.clear();
          this.markSelection();
        }
      };
      document.addEventListener("mousemove", onMarqueeMove);
      document.addEventListener("mouseup", onMarqueeUp);
    };
    stage.addEventListener("mousedown", onStageMouseDown);

    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const p = this.toWorld(event.clientX, event.clientY);
      const hit = this.hitTest(p);
      if (hit && !this.selection.has(hit)) this.select(hit, false);
      this.callbacks.onContextMenu(event, [...this.selection]);
    };
    stage.addEventListener("contextmenu", onContextMenu);

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        target.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
      ) return;
      // Never steal shortcuts from another open editor (e.g. a note being
      // typed in a neighbouring tab).
      const targetLeaf = target.closest?.(".workspace-leaf");
      const ownLeaf = this.stage.closest?.(".workspace-leaf");
      if (targetLeaf && ownLeaf && targetLeaf !== ownLeaf) return;
      if (event.code === "Space") {
        this.spaceDown = true;
        return;
      }
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) this.callbacks.onRedo();
        else this.callbacks.onUndo();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        this.callbacks.onRedo();
        return;
      }
      if (mod && key === "a") {
        event.preventDefault();
        this.selectAll();
        return;
      }
      if (mod && key === "c") {
        event.preventDefault();
        this.copySelection();
        return;
      }
      if (mod && key === "v") {
        event.preventDefault();
        this.callbacks.onPaste(this.pointerTracked ? this.lastPointerWorld : this.centerWorld());
        return;
      }
      if (mod && key === "d") {
        event.preventDefault();
        this.duplicateSelection();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        this.deleteSelection();
        return;
      }
      if (event.key === "Escape") {
        if (this.stampSpec) this.setStamp(null);
        this.selection.clear();
        this.markSelection();
        this.callbacks.onToolChange("select");
        this.setTool("select");
        return;
      }
      if (event.key.startsWith("Arrow") && this.selection.size) {
        event.preventDefault();
        this.callbacks.onGestureStart();
        const step = event.shiftKey ? 10 : 1;
        const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        const moves: Array<{ id: string; x: number; y: number }> = [];
        const changes: Array<{ id: string; changes: Partial<CustomElement> }> = [];
        for (const id of this.selection) {
          if (id === "heading") continue;
          const card = this.nodeEls.get(id);
          if (card) {
            const x = (parseFloat(card.style.left) || 0) + dx;
            const y = (parseFloat(card.style.top) || 0) + dy;
            card.style.left = `${x}px`;
            card.style.top = `${y}px`;
            moves.push({ id, x, y });
            continue;
          }
          const el = this.custom.find((entry) => entry.id === id);
          if (el) {
            el.x += dx;
            el.y += dy;
            this.redrawCustom(id);
            changes.push({ id, changes: { x: el.x, y: el.y } });
          }
        }
        if (moves.length) this.callbacks.onNodesMove(moves);
        if (changes.length) this.callbacks.onCustomChangeMany(changes);
        this.syncLines();
        this.reflowCustom();
        this.drawHandles();
        return;
      }
      const map: Record<string, RenderTool> = {
        v: "select", h: "pan", r: "rectangle", o: "ellipse",
        d: "diamond", a: "arrow", l: "line", t: "text", e: "eraser",
      };
      const tool = map[key];
      if (tool && !mod) {
        this.setTool(tool);
        this.callbacks.onToolChange(tool);
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") this.spaceDown = false;
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);

    this.cleanup.push(() => {
      stage.removeEventListener("wheel", onWheel);
      stage.removeEventListener("mousemove", onStageMove);
      stage.removeEventListener("mousedown", onStageMouseDown);
      stage.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
    });
  }

  private editNewText(x: number, y: number, done: (text: string) => void): void {
    const stageRect = this.stage.getBoundingClientRect();
    const screenX = stageRect.left + this.viewport.panX + x * this.viewport.zoom;
    const screenY = stageRect.top + this.viewport.panY + y * this.viewport.zoom;
    this.openTextEditor("", screenX, screenY, done);
  }

  /** Cards and shapes fully inside a freshly drawn container. */
  private containedIds(rect: Rect): string[] {
    const ids: string[] = [];
    for (const node of this.model.nodes) {
      if (node.kind === "anchor" || node.kind === "timeline" || node.kind === "heading") continue;
      const cardRect = this.rectOfNode(node.id);
      if (!cardRect) continue;
      const center = { x: cardRect.x + cardRect.w / 2, y: cardRect.y + cardRect.h / 2 };
      if (insideRect(rect, center)) ids.push(node.id);
    }
    for (const el of this.custom) {
      if (el.type === "arrow" || el.type === "line") continue;
      const center = { x: el.x + el.w / 2, y: el.y + el.h / 2 };
      if (insideRect(rect, center)) ids.push(el.id);
    }
    return ids;
  }

  fit(stageWidth: number, stageHeight: number): void {
    const padding = 48;
    const zoom = Math.min(
      (stageWidth - padding) / this.model.width,
      (stageHeight - padding) / this.model.height,
      1,
    );
    const safeZoom = Math.min(3, Math.max(0.25, zoom));
    this.viewport.zoom = safeZoom;
    this.viewport.panX = (stageWidth - this.model.width * safeZoom) / 2;
    this.viewport.panY = (stageHeight - this.model.height * safeZoom) / 2;
    this.applyViewport();
    this.callbacks.onViewportChange(safeZoom, this.viewport.panX, this.viewport.panY);
  }

  zoomBy(factor: number, stageWidth: number, stageHeight: number): void {
    const old = this.viewport.zoom;
    const next = Math.min(3, Math.max(0.25, old * factor));
    const centerX = stageWidth / 2;
    const centerY = stageHeight / 2;
    const worldX = (centerX - this.viewport.panX) / old;
    const worldY = (centerY - this.viewport.panY) / old;
    this.viewport.zoom = next;
    this.viewport.panX = centerX - worldX * next;
    this.viewport.panY = centerY - worldY * next;
    this.applyViewport();
    this.callbacks.onViewportChange(next, this.viewport.panX, this.viewport.panY);
  }

  resetViewport(): void {
    this.viewport = { zoom: 1, panX: 0, panY: 0 };
    this.applyViewport();
    this.callbacks.onViewportChange(1, 0, 0);
  }

  private applyViewport(): void {
    const { zoom, panX, panY } = this.viewport;
    this.canvas.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
  }
}
