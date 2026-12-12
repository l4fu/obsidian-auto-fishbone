import {
  App,
  ItemView,
  Modal,
  Notice,
  Setting,
  TFile,
  WorkspaceLeaf,
  type HoverPopover,
  type ViewStateResult,
} from "obsidian";
import type ObBonePlugin from "../main";
import {
  clampSpread,
  createDefaultGroup,
  emptyLayout,
  normalizeLayout,
  spreadFromDensity,
  uid,
  type CustomElement,
  type ElementStylePatch,
  type FishboneData,
  type FilterGroup,
  type Item,
  type LayoutDensity,
  type LayoutModel,
  type LibraryItemSpec,
} from "../model/types";
import {
  FishboneRenderer,
  type AlignMode,
  type RenderTool,
  type Viewport,
} from "../render/FishboneRenderer";
import { LayoutEngine } from "../render/LayoutEngine";
import { clampLogoScale, HEADING_LOGOS, logoLibrarySpecs, MAX_LOGO_SCALE, MIN_LOGO_SCALE } from "../render/Logos";
import { libraryThumbnailSvg } from "../render/LibraryPreview";
import { resolveIconSpecs } from "../storage/IconLibrary";
import {
  customElementsToLibraryItem,
  libraryItemToCustom,
  parseExcalidrawLibrary,
  serializeLibrary,
} from "../storage/ExcalidrawLib";
import { AxisConfigModal } from "./AxisConfigModal";

export const FISHBONE_VIEW_TYPE = "ob-bone-view";

interface ClipboardSnapshot {
  customs: CustomElement[];
  items: Array<{ item: Item; boneId: string; x: number; y: number }>;
  anchor: { x: number; y: number };
}

/** Shared across views so Ctrl+C in one tab can be pasted in another. */
let sharedClipboard: ClipboardSnapshot | null = null;

const STROKE_SWATCHES = ["#1e1e1e", "#e03131", "#2f9e44", "#1971c2", "#9c36b5", "#e8590c", "#0c8599", "#ffffff"];
const FILL_SWATCHES = ["transparent", "#a5d8ff", "#b2f2bb", "#ffec99", "#ffd8a8", "#eebefa", "#c3fae8", "#ffffff"];
const TEXT_SWATCHES = ["#ffffff", "#000000", "#1e1e1e", "#374151", "#e03131", "#1971c2", "#2f9e44"];
const FONT_OPTIONS = [
  { value: "", label: "默认" },
  { value: "Excalifont, Virgil, sans-serif", label: "Excalifont" },
  { value: "Arial, Helvetica, sans-serif", label: "Arial / Helvetica" },
  { value: '"Microsoft YaHei", "微软雅黑", sans-serif', label: "微软雅黑" },
  { value: '"SimHei", "黑体", sans-serif', label: "黑体" },
  { value: '"Songti SC", SimSun, serif', label: "宋体" },
  { value: "Georgia, serif", label: "Georgia" },
];

export class FishboneView extends ItemView {
  /** Implemented so Obsidian's Page Preview plugin can own a popover here. */
  hoverPopover: HoverPopover | null = null;
  private data: FishboneData | null = null;
  private sourcePath = "";
  /** Set when this view renders one note by reading order (never rewrites it). */
  private singleDocPath = "";
  private renderer: FishboneRenderer | null = null;
  private renderHost!: HTMLElement;
  private currentTool: RenderTool = "select";
  private helpReminderShown = false;
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private model: LayoutModel | null = null;
  private selection: string[] = [];
  private inspectorEl: HTMLElement | null = null;
  private contextMenuEl: HTMLElement | null = null;
  private contextMenuDismiss: ((event: MouseEvent) => void) | null = null;
  private lastStyleUndoAt = 0;

  constructor(leaf: WorkspaceLeaf, private plugin: ObBonePlugin) {
    super(leaf);
  }

  getViewType(): string {
    return FISHBONE_VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.data?.meta.topic ?? "Auto-Fishbone";
  }

  getIcon(): string {
    return "git-branch";
  }

  async onOpen(): Promise<void> {
    this.renderAll();
  }

  /** Persist the bound file so the view restores after an Obsidian restart. */
  getState(): Record<string, unknown> {
    return {
      file: this.sourcePath,
      singleDoc: this.singleDocPath || undefined,
    };
  }

  override async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const s = state as { file?: unknown; singleDoc?: unknown } | null;
    const filePath = s?.file;
    if (typeof filePath !== "string" || !filePath) return;
    if (typeof s?.singleDoc === "string" && s.singleDoc) {
      // Hydrate only this view. Calling openNoteAsFishbone() here used to
      // re-enter setViewState() -> setState() recursively.
      const note = this.app.vault.getAbstractFileByPath(s.singleDoc);
      if (note instanceof TFile) {
        const data = await this.plugin.buildSingleDocData(note);
        this.setData(data, s.singleDoc, s.singleDoc);
      }
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile)) return;
    const data = await this.plugin.loadFishboneFile(file);
    if (!data) return;
    this.setData(data, filePath);
    this.plugin.rememberFishboneFile(filePath);
  }

  async onClose(): Promise<void> {
    (this.hoverPopover as unknown as { hide?: () => void } | null)?.hide?.();
    this.hoverPopover = null;
    this.closeContextMenu();
    this.renderer?.destroy();
    this.contentEl.empty();
  }

  setData(data: FishboneData, sourcePath = "", singleDocPath?: string): void {
    this.data = data;
    this.sourcePath = sourcePath;
    this.singleDocPath = singleDocPath ?? "";
    normalizeLayout(data);
    // Freshly generated diagrams carry neither spread nor density: adopt the
    // configured default. A diagram the user already adjusted keeps its own.
    if (data.meta.spread === undefined) {
      data.meta.spread = clampSpread(this.plugin.settings.layoutSpread);
    }
    this.renderAll();
  }

  /**
   * Set the continuous fishbone length (0.8–1.5). Only structural spacing and
   * bone length change: cards, fonts and — crucially — manual positions are
   * left untouched, so sliding never re-slots the diagram.
   */
  setSpread(value: number): void {
    if (!this.data) return;
    const next = clampSpread(value);
    const current = clampSpread(this.data.meta.spread);
    if (Math.abs(next - current) < 0.001) return;
    this.pushUndo();
    this.data.meta.spread = next;
    void this.plugin.persistView(this);
  }

  /**
   * Uniform scale of the embedded start artwork (0.6–2.5). The SVG keeps its
   * viewBox aspect ratio, so the name label stays on the black fill and the
   * connector port stays glued to the main spine.
   */
  setLogoScale(value: number): void {
    if (!this.data) return;
    const next = clampLogoScale(value);
    const current = clampLogoScale(this.data.meta.logoScale);
    if (Math.abs(next - current) < 0.01) return;
    this.pushUndo();
    this.data.meta.logoScale = next;
    void this.plugin.persistView(this);
  }

  /** @deprecated Old three-tier entry point; maps onto the continuous slider. */
  switchDensity(value?: LayoutDensity): void {
    if (!value) {
      new Notice("布局密度已改为「鱼骨长度」滑块，请拖动工具栏滑块");
      return;
    }
    this.setSpread(spreadFromDensity(value));
  }

  isSingleDoc(): boolean {
    return Boolean(this.singleDocPath);
  }

  getSingleDocPath(): string {
    return this.singleDocPath;
  }

  /** Re-parse the source note by reading order (single-doc mode only). */
  reparseSingleDoc(): void {
    if (!this.singleDocPath) return;
    void this.plugin.refreshSingleDoc(this);
  }

  getData(): FishboneData | null {
    return this.data;
  }

  getSourcePath(): string {
    return this.sourcePath;
  }

  redrawPublic(): void {
    this.renderAll();
  }

  switchShape(): void {
    if (!this.data) return;
    this.pushUndo();
    this.data.meta.shape = this.data.meta.shape === "expand" ? "converge" : "expand";
    this.data.meta.rules.options.shape = this.data.meta.shape;
    if (this.data.layout?.positions) this.data.layout.positions = {};
    void this.plugin.persistView(this);
  }

  regenerate(): void {
    if (!this.data) return;
    if (this.isSingleDoc()) {
      this.reparseSingleDoc();
      return;
    }
    void this.plugin.rebuildFromRequest(this, this.data.meta.rules);
  }

  openAxisPicker(): void {
    if (!this.data) return;
    const request = this.data.meta.rules;
    const axes: AxisEntry[] = [
      {
        label: "主轴",
        group: request.mainAxis,
        onSave: (group) => {
          request.mainAxis = group;
          void this.plugin.rebuildFromRequest(this, request);
        },
      },
      ...request.subAxes.map((axis, index) => ({
        label: `子轴 ${index + 1}`,
        group: axis,
        onSave: (group: FilterGroup) => {
          request.subAxes[index] = group;
          void this.plugin.rebuildFromRequest(this, request);
        },
      })),
    ];
    new AxisPickModal(this.app, axes).open();
  }

  addSubAxis(): void {
    if (!this.data) return;
    const request = this.data.meta.rules;
    const group = createDefaultGroup(`子轴 ${request.subAxes.length + 1}`, request.subAxes.length);
    new AxisConfigModal(this.app, group, (saved) => {
      request.subAxes.push(saved);
      void this.plugin.rebuildFromRequest(this, request);
    }).open();
  }

  /** Clear all manual layout edits and restore the deterministic layout. */
  resetLayout(): void {
    if (!this.data) return;
    this.pushUndo();
    // Reset geometry (drag offsets / sizes) but keep user text, styles and
    // free-form shapes. Deleted cards stay deleted until explicitly restored.
    const previous = this.data.layout;
    const next = emptyLayout();
    next.texts = previous?.texts ?? {};
    next.deletedCards = [...(previous?.deletedCards ?? [])];
    next.cardStyles = previous?.cardStyles ?? {};
    next.customElements = (previous?.customElements ?? []).map((element) => ({
      ...element,
      children: undefined,
    }));
    this.data.layout = next;
    void this.plugin.persistView(this).then(() => {
      window.requestAnimationFrame(() => {
        const { width, height } = this.stageSize();
        this.renderer?.fit(width, height);
      });
    });
    new Notice("视图已重置：大骨恢复平行，卡片回到自动位置");
  }

  /** Bring back every card removed with Delete / the eraser. */
  restoreDeletedCards(): void {
    if (!this.data) return;
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    const count = (layout.deletedCards ?? []).length;
    layout.deletedCards = [];
    void this.plugin.persistView(this);
    new Notice(count ? `已恢复 ${count} 张卡片` : "没有被删除的卡片");
  }

  private pushUndo(): void {
    if (!this.data) return;
    this.undoStack.push(JSON.stringify(this.data));
    if (this.undoStack.length > 50) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Continuous inspector edits share one undo step per short burst. */
  private pushStyleUndo(): void {
    const now = Date.now();
    if (now - this.lastStyleUndoAt < 900) return;
    this.lastStyleUndoAt = now;
    this.pushUndo();
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (!previous || !this.data) {
      new Notice("没有可撤销的操作");
      return;
    }
    this.redoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(previous) as FishboneData;
    void this.plugin.persistView(this);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (!next || !this.data) {
      new Notice("没有可重做的操作");
      return;
    }
    this.undoStack.push(JSON.stringify(this.data));
    this.data = JSON.parse(next) as FishboneData;
    void this.plugin.persistView(this);
  }

  setTool(tool: RenderTool): void {
    this.currentTool = tool;
    this.renderer?.setTool(tool);
    this.contentEl.querySelectorAll(".ob-bone-tool-btn").forEach((el) => {
      el.toggleClass("is-active", el.getAttribute("data-tool") === tool);
    });
  }

  /** Command / palette entry points for the editing actions. */
  deleteSelection(): void {
    this.renderer?.deleteSelection();
  }

  duplicateSelection(): void {
    this.renderer?.duplicateSelection();
  }

  copySelection(): void {
    this.renderer?.copySelection();
  }

  pasteClipboard(): void {
    this.paste();
  }

  selectAllElements(): void {
    this.renderer?.selectAll();
  }

  // -------------------------------------------------------------- library

  /** Insert a built-in icon (or any library item) as a grouped set of shapes. */
  insertIcon(name: string): void {
    const spec = resolveIconSpecs(this.plugin.settings.iconOverrides ?? {}).find(
      (entry) => entry.name === name,
    );
    if (spec) this.insertLibraryItem(spec);
  }

  /** Arm a library item so the next canvas click stamps it at that point. */
  armLibraryStamp(spec: LibraryItemSpec): void {
    if (!this.data) return;
    this.setTool("select");
    this.renderer?.setStamp(spec);
    new Notice(`已选中「${spec.name}」：在画布上单击即可放置（可连续放置，按 Esc 取消）`);
  }

  insertLibraryItem(spec: LibraryItemSpec, at?: { x: number; y: number }): void {
    if (!this.data) return;
    const center = at ?? this.renderer?.centerWorld() ?? { x: 420, y: 420 };
    let maxX = 0;
    let maxY = 0;
    for (const shape of spec.elements) {
      maxX = Math.max(maxX, shape.x + shape.w);
      maxY = Math.max(maxY, shape.y + shape.h);
    }
    const place = {
      x: Math.max(0, Math.round(center.x - maxX / 2)),
      y: Math.max(0, Math.round(center.y - maxY / 2)),
    };
    const elements = libraryItemToCustom(spec, place);
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    (layout.customElements ??= []).push(...elements);
    void this.plugin.persistView(this);
    new Notice(`已插入「${spec.name}」（${elements.length} 个图元，整体可拖动）`);
  }

  // ------------------------------------------------------------- spine tail

  /** Set the spine tail from a live drag (quiet persist, no redraw mid-gesture). */
  setSpineEnd(x: number): void {
    if (!this.data) return;
    const layout = (this.data.layout ??= emptyLayout());
    layout.spineEndX = Math.round(x);
    void this.plugin.persistViewQuiet(this);
  }

  /** Trim the main spine back to just past the last big bone. */
  trimSpine(): void {
    if (!this.data || !this.model?.spineTail) return;
    const tail = this.model.spineTail;
    if (Math.abs(tail.tailX - tail.trimmedX) < 1) {
      new Notice("主轴已是最短（不能再越过最后一个大刺）");
      return;
    }
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    layout.spineEndX = Math.round(tail.trimmedX);
    void this.plugin.persistView(this);
  }

  /** Restore the automatic full-length spine. */
  restoreSpine(): void {
    if (!this.data) return;
    const layout = this.data.layout;
    if (!layout || layout.spineEndX === undefined) {
      new Notice("主轴已是自动长度");
      return;
    }
    this.pushUndo();
    delete layout.spineEndX;
    void this.plugin.persistView(this);
  }

  openLibraryPicker(): void {
    const libraries = this.plugin.settings.libraries ?? {};
    const logos = logoLibrarySpecs() as LibraryItemSpec[];
    const builtins = resolveIconSpecs(this.plugin.settings.iconOverrides ?? {});
    new LibraryPickerModal(this.app, logos, builtins, libraries, (spec) => this.armLibraryStamp(spec)).open();
  }

  importLibraryFile(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".excalidrawlib,.json,application/json";
    input.multiple = true;
    input.onchange = async () => {
      const files = Array.from(input.files ?? []);
      for (const file of files) {
        const name = file.name.replace(/\.(excalidrawlib|json)$/i, "") || "导入素材库";
        await this.importLibraryText(name, await file.text());
      }
    };
    input.click();
  }

  async importLibraryText(name: string, text: string): Promise<void> {
    try {
      const parsed = parseExcalidrawLibrary(text, name);
      const libraries = (this.plugin.settings.libraries ??= {});
      libraries[parsed.name] = parsed.items;
      await this.plugin.saveSettings();
      new Notice(`已导入素材库「${parsed.name}」：${parsed.items.length} 个素材`);
    } catch (error) {
      new Notice(`导入失败：${String(error)}`);
    }
  }

  /** Export the current selection (or all drawn shapes) as .excalidrawlib. */
  exportSelectionAsLibrary(): void {
    const list = this.data?.layout?.customElements ?? [];
    const chosen = this.selection.length
      ? list.filter((el) => this.selection.includes(el.id))
      : list;
    const item = customElementsToLibraryItem("Auto-Fishbone 选中元素", chosen);
    if (!item) {
      new Notice("没有可导出的自绘元素（卡片请先转换为自绘形状）");
      return;
    }
    const content = serializeLibrary([item]);
    void this.plugin.exportLibraryFile(`auto-fishbone-selection.excalidrawlib`, content);
  }

  // --------------------------------------------------------- edit actions

  private getCustom(id: string): CustomElement | undefined {
    return this.data?.layout?.customElements?.find((el) => el.id === id);
  }

  private getItemRecord(id: string): { boneIndex: number; item: Item } | null {
    if (!this.data) return null;
    for (let index = 0; index < this.data.bones.length; index += 1) {
      const found = this.data.bones[index].items.find((item) => item.id === id);
      if (found) return { boneIndex: index, item: found };
    }
    return null;
  }

  private deleteMany(ids: string[]): void {
    if (!this.data || !ids.length) return;
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    const list = (layout.customElements ??= []);
    const deleted = (layout.deletedCards ??= []);
    const positions = (layout.positions ??= {});
    const texts = (layout.texts ??= {});
    const sizes = (layout.sizes ??= {});
    const cardStyles = (layout.cardStyles ??= {});
    let count = 0;
    for (const id of ids) {
      const index = list.findIndex((el) => el.id === id);
      if (index >= 0) {
        list.splice(index, 1);
        count += 1;
        // Detach anything bound to / grouped with the removed shape.
        for (const el of list) {
          if (el.startBinding?.nodeId === id) el.startBinding = undefined;
          if (el.endBinding?.nodeId === id) el.endBinding = undefined;
          if (el.children) el.children = el.children.filter((child) => child !== id);
        }
        continue;
      }
      // A card (item / filter card / fish head). Record a real deletion that a
      // plain "reset view" will not undo; Ctrl+Z does.
      if (!deleted.includes(id)) deleted.push(id);
      if (id.startsWith("title:")) {
        const axisId = id.slice("title:".length);
        for (const bone of this.data.bones) {
          const key = bone.axisId || bone.id;
          if (key === axisId && !deleted.includes(bone.id)) deleted.push(bone.id);
        }
      }
      delete positions[id];
      delete texts[id];
      delete sizes[id];
      delete cardStyles[id];
      for (const el of list) {
        if (el.startBinding?.nodeId === id) el.startBinding = undefined;
        if (el.endBinding?.nodeId === id) el.endBinding = undefined;
        if (el.children) el.children = el.children.filter((child) => child !== id);
      }
      count += 1;
    }
    this.selection = this.selection.filter((id) => !ids.includes(id));
    void this.plugin.persistView(this);
    new Notice(`已删除 ${count} 个元素（Ctrl+Z 撤销，「恢复删除的卡片」可全部找回）`);
  }

  private copy(ids: string[], silent = false): void {
    if (!this.data) return;
    const customs: CustomElement[] = [];
    const items: ClipboardSnapshot["items"] = [];
    const points: Array<{ x: number; y: number }> = [];
    for (const id of ids) {
      const custom = this.getCustom(id);
      if (custom) {
        customs.push(JSON.parse(JSON.stringify(custom)) as CustomElement);
        points.push({ x: custom.x, y: custom.y });
        continue;
      }
      const record = this.getItemRecord(id);
      if (record) {
        const node = this.model?.nodes.find((entry) => entry.id === id);
        const pos = this.data.layout?.positions?.[id] ?? { x: node?.x ?? 0, y: node?.y ?? 0 };
        items.push({
          item: JSON.parse(JSON.stringify(record.item)) as Item,
          boneId: this.data.bones[record.boneIndex].axisId || this.data.bones[record.boneIndex].id,
          x: pos.x,
          y: pos.y,
        });
        points.push({ x: pos.x, y: pos.y });
      }
    }
    if (!customs.length && !items.length) {
      if (!silent) new Notice("所选内容无法复制（筛选卡与鱼头请改用「创建副本」或重新生成）");
      return;
    }
    sharedClipboard = {
      customs,
      items,
      anchor: {
        x: Math.min(...points.map((p) => p.x)),
        y: Math.min(...points.map((p) => p.y)),
      },
    };
    if (!silent) new Notice(`已复制 ${customs.length + items.length} 个元素（Ctrl+V 粘贴）`);
  }

  private paste(at?: { x: number; y: number }): void {
    if (!this.data) return;
    const clip = sharedClipboard;
    if (!clip || (!clip.customs.length && !clip.items.length)) {
      new Notice("剪贴板为空");
      return;
    }
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    const list = (layout.customElements ??= []);
    const positions = (layout.positions ??= {});
    const dx = at ? at.x - clip.anchor.x : 24;
    const dy = at ? at.y - clip.anchor.y : 24;
    const groupMap = new Map<string, string>();
    for (const source of clip.customs) {
      let groupId = source.groupId;
      if (groupId) {
        if (!groupMap.has(groupId)) groupMap.set(groupId, uid("grp"));
        groupId = groupMap.get(groupId);
      }
      list.push({
        ...JSON.parse(JSON.stringify(source)) as CustomElement,
        id: uid("paste"),
        x: Math.round(source.x + dx),
        y: Math.round(source.y + dy),
        groupId,
        startBinding: undefined,
        endBinding: undefined,
        children: undefined,
      });
    }
    for (const entry of clip.items) {
      const bone =
        this.data.bones.find((candidate) => (candidate.axisId || candidate.id) === entry.boneId) ??
        this.data.bones[0];
      if (!bone) continue;
      const newItem: Item = { ...entry.item, id: uid("item") };
      bone.items.push(newItem);
      positions[newItem.id] = { x: Math.round(entry.x + dx), y: Math.round(entry.y + dy) };
    }
    void this.plugin.persistView(this);
    new Notice(`已粘贴 ${clip.customs.length + clip.items.length} 个元素`);
  }

  private duplicate(ids: string[]): void {
    this.copy(ids, true);
    if (!sharedClipboard) return;
    const anchor = { ...sharedClipboard.anchor };
    this.paste({ x: anchor.x + 28, y: anchor.y + 28 });
  }

  private reorder(ids: string[], to: "front" | "back"): void {
    if (!this.data || !ids.length) return;
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    const list = layout.customElements ?? [];
    const picked = list.filter((el) => ids.includes(el.id));
    const rest = list.filter((el) => !ids.includes(el.id));
    layout.customElements = to === "front" ? [...rest, ...picked] : [...picked, ...rest];
    void this.plugin.persistView(this);
    new Notice(to === "front" ? "已置于顶层" : "已置于底层");
  }

  private groupSelection(ungroup: boolean): void {
    if (!this.data) return;
    const ids = this.selection.filter((id) => Boolean(this.getCustom(id)));
    if (!ungroup && ids.length < 2) {
      new Notice("请至少选中两个自绘元素再组合");
      return;
    }
    if (!ids.length) return;
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    const list = (layout.customElements ??= []);
    const groupId = ungroup ? undefined : uid("grp");
    for (const id of ids) {
      const target = list.find((el) => el.id === id);
      if (target) target.groupId = groupId;
    }
    void this.plugin.persistViewQuiet(this);
    new Notice(ungroup ? "已取消组合" : `已组合 ${ids.length} 个元素（整体拖动）`);
  }

  private styleChange(ids: string[], patch: ElementStylePatch): void {
    if (!this.data) return;
    const layout = (this.data.layout ??= emptyLayout());
    const list = (layout.customElements ??= []);
    const cardStyles = (layout.cardStyles ??= {});
    for (const id of ids) {
      const custom = list.find((el) => el.id === id);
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
        continue;
      }
      const style = (cardStyles[id] ??= {});
      if (patch.color !== undefined) style.border = patch.color;
      if (patch.fill !== undefined) style.bg = patch.fill;
      if (patch.strokeWidth !== undefined) style.strokeWidth = patch.strokeWidth;
      if (patch.opacity !== undefined) style.opacity = patch.opacity;
      if (patch.fontSize !== undefined) style.fontSize = patch.fontSize;
      if (patch.fontFamily !== undefined) style.fontFamily = patch.fontFamily;
      if (patch.textColor !== undefined) style.text = patch.textColor;
      if (patch.labelRect !== undefined) style.labelRect = patch.labelRect;
    }
    void this.plugin.persistViewQuiet(this);
  }

  private resizeNodes(sizes: Array<{ id: string; w: number; h: number }>): void {
    if (!this.data) return;
    const map = ((this.data.layout ??= emptyLayout()).sizes ??= {});
    for (const size of sizes) map[size.id] = { w: size.w, h: size.h };
    void this.plugin.persistViewQuiet(this);
  }

  private addManyCustom(elements: CustomElement[]): void {
    if (!this.data || !elements.length) return;
    this.pushUndo();
    const layout = (this.data.layout ??= emptyLayout());
    (layout.customElements ??= []).push(...elements);
    this.selection = elements.map((el) => el.id);
    void this.plugin.persistView(this);
  }

  // ------------------------------------------------------------ inspector

  private updateInspector(ids: string[]): void {
    const el = this.inspectorEl;
    if (!el) return;
    el.empty();
    if (!ids.length || !this.data) {
      el.addClass("is-hidden");
      return;
    }
    el.removeClass("is-hidden");
    const firstCustom = ids.map((id) => this.getCustom(id)).find(Boolean);
    const firstNodeId = ids.find((id) => !this.getCustom(id));
    const firstNode = firstNodeId ? this.model?.nodes.find((node) => node.id === firstNodeId) : undefined;
    const cardStyle = firstNodeId ? this.data.layout?.cardStyles?.[firstNodeId] : undefined;

    el.createDiv({ cls: "ob-bone-inspector-head", text: `已选中 ${ids.length} 个元素` });
    el.createDiv({
      cls: "ob-bone-inspector-sub",
      text: ids.length === 1
        ? firstCustom
          ? `自绘 ${firstCustom.type}${firstCustom.name ? ` · ${firstCustom.name}` : ""}`
          : firstNode
            ? `卡片 · ${firstNode.kind}`
            : "元素"
        : "批量编辑会应用到全部选中元素",
    });

    // ---- text ---------------------------------------------------------
    if (ids.length === 1) {
      const id = ids[0];
      if (firstCustom) {
        const row = this.inspectorRow(el, "文字");
        const area = row.createEl("textarea", { cls: "ob-bone-inspector-text" });
        area.value = firstCustom.text ?? "";
        area.placeholder = "双击元素也可直接编辑文字";
        area.onchange = () => this.renderer?.applyStyle([id], { text: area.value });
      } else if (firstNode) {
        const labelRow = this.inspectorRow(el, "标题");
        const label = labelRow.createEl("input", { type: "text", cls: "ob-bone-inspector-input" });
        label.value = firstNode.label ?? "";
        const summaryRow = this.inspectorRow(el, "副标题 / 章节");
        const summary = summaryRow.createEl("input", { type: "text", cls: "ob-bone-inspector-input" });
        summary.value = firstNode.summary ?? "";
        const commit = () => this.renderer?.editNodeText(id, label.value, summary.value);
        label.onchange = commit;
        summary.onchange = commit;
      }
    }

    // ---- size ---------------------------------------------------------
    const width = firstCustom?.w ?? firstNode?.w ?? 230;
    const height = firstCustom?.h ?? firstNode?.h ?? 76;
    const sizeRow = this.inspectorRow(el, "尺寸 W × H");
    const wInput = sizeRow.createEl("input", { type: "number", cls: "ob-bone-inspector-num" });
    wInput.value = String(Math.round(width));
    wInput.min = "24";
    const hInput = sizeRow.createEl("input", { type: "number", cls: "ob-bone-inspector-num" });
    hInput.value = String(Math.round(height));
    hInput.min = "20";
    const applySize = () => this.renderer?.resizeSelection(Number(wInput.value), Number(hInput.value));
    wInput.onchange = applySize;
    hInput.onchange = applySize;

    // ---- structure artwork scale -------------------------------------
    // Scaling is uniform on the SVG graphic itself. The connector port and
    // the label rectangle both use normalized viewBox coordinates, so the
    // main spine stays glued and the name stays on the black fill.
    if (ids.includes("heading") && this.model?.headingLogo) {
      const scaleRow = this.inspectorRow(el, "LOGO 缩放");
      const scale = scaleRow.createEl("input", { type: "range", cls: "ob-bone-inspector-range" });
      scale.min = String(MIN_LOGO_SCALE);
      scale.max = String(MAX_LOGO_SCALE);
      scale.step = "0.05";
      const initial = clampLogoScale(this.data.meta.logoScale);
      scale.value = String(initial);
      const readout = scaleRow.createSpan({
        cls: "ob-bone-spread-value",
        text: `${Math.round(initial * 100)}%`,
      });
      scale.oninput = () => (readout.textContent = `${Math.round(Number(scale.value) * 100)}%`);
      scale.onchange = () => this.setLogoScale(Number(scale.value));
    }

    // ---- heading text area -------------------------------------------
    // The name box can be resized / moved so long titles get room. Values are
    // percentages of the artwork viewBox; the renderer clamps them to stay
    // inside the logo and auto-shrinks the font to avoid clipping.
    if (ids.includes("heading") && this.model?.headingLogo) {
      const logo = HEADING_LOGOS[this.model.headingLogo];
      const headingStyle = this.data.layout?.cardStyles?.heading;
      const current = { ...logo.label, ...(headingStyle?.labelRect ?? {}) };
      el.createDiv({
        cls: "ob-bone-inspector-sub",
        text: "文字区域（可在画布上直接拖动/拉伸，文字自动缩放不遮挡）",
      });
      const pct = (v: number) => Math.round(v * 100);
      const fields: Array<{ key: keyof typeof current; label: string; min: number; max: number }> = [
        { key: "w", label: "宽", min: 12, max: 90 },
        { key: "h", label: "高", min: 12, max: 90 },
        { key: "x", label: "水平", min: 0, max: 88 },
        { key: "y", label: "垂直", min: 0, max: 88 },
      ];
      const draft = { ...current };
      const commitArea = () =>
        this.renderer?.applyStyle(["heading"], {
          labelRect: {
            x: draft.x,
            y: draft.y,
            w: draft.w,
            h: draft.h,
          },
        });
      for (const field of fields) {
        const row = this.inspectorRow(el, field.label);
        const input = row.createEl("input", { type: "number", cls: "ob-bone-inspector-num" });
        input.value = String(pct(current[field.key]));
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = "1";
        input.onchange = () => {
          const raw = Number(input.value);
          if (!Number.isFinite(raw)) return;
          draft[field.key] = Math.max(field.min, Math.min(field.max, raw)) / 100;
          commitArea();
        };
      }
      const resetRow = this.inspectorRow(el, "恢复默认");
      const reset = resetRow.createEl("button", { text: "重置文字区域", cls: "ob-bone-inspector-button" });
      reset.onclick = () => {
        draft.x = logo.label.x;
        draft.y = logo.label.y;
        draft.w = logo.label.w;
        draft.h = logo.label.h;
        commitArea();
        this.updateInspector(ids);
      };
    }

    // ---- stroke / fill ------------------------------------------------
    const stroke = firstCustom?.color ?? cardStyle?.border ?? this.plugin.settings.defaultStrokeColor ?? "#1e1e1e";
    const fill = firstCustom?.fill ?? cardStyle?.bg ?? this.plugin.settings.defaultFillColor ?? "transparent";
    const strokeRow = this.inspectorRow(el, "描边");
    const strokeInput = strokeRow.createEl("input", { type: "color", cls: "ob-bone-color-input" });
    strokeInput.value = /^#[0-9a-f]{6}$/i.test(stroke) ? stroke : "#1e1e1e";
    strokeInput.oninput = () => this.renderer?.applyStyle(ids, { color: strokeInput.value });
    const strokeSwatches = el.createDiv({ cls: "ob-bone-swatches" });
    for (const color of STROKE_SWATCHES) {
      strokeSwatches.createEl("button", {
        cls: "ob-bone-swatch",
        title: color,
      }).style.background = color;
      const button = strokeSwatches.lastElementChild as HTMLButtonElement;
      button.onclick = () => {
        strokeInput.value = color;
        this.renderer?.applyStyle(ids, { color });
      };
    }

    const fillRow = this.inspectorRow(el, "填充");
    const fillInput = fillRow.createEl("input", { type: "color", cls: "ob-bone-color-input" });
    fillInput.value = /^#[0-9a-f]{6}$/i.test(fill) ? fill : "#ffffff";
    fillInput.oninput = () => this.renderer?.applyStyle(ids, { fill: fillInput.value });
    fillRow.createEl("button", { text: "透明", cls: "ob-bone-mini-btn" }).onclick = () =>
      this.renderer?.applyStyle(ids, { fill: "transparent" });
    const fillSwatches = el.createDiv({ cls: "ob-bone-swatches" });
    for (const color of FILL_SWATCHES) {
      fillSwatches.createEl("button", { cls: "ob-bone-swatch", title: color });
      const button = fillSwatches.lastElementChild as HTMLButtonElement;
      button.style.background = color === "transparent"
        ? "repeating-linear-gradient(45deg,#ccc 0 4px,#fff 4px 8px)"
        : color;
      button.onclick = () => this.renderer?.applyStyle(ids, { fill: color });
    }

    // ---- line style / opacity / typography ---------------------------
    const lineRow = this.inspectorRow(el, "线宽 / 线型");
    const widthSelect = lineRow.createEl("select", { cls: "ob-bone-inspector-select" });
    for (const value of [1, 2, 4, 8]) {
      widthSelect.createEl("option", { text: String(value), value: String(value) });
    }
    widthSelect.value = String(firstCustom?.strokeWidth ?? cardStyle?.strokeWidth ?? 2);
    widthSelect.onchange = () => this.renderer?.applyStyle(ids, { strokeWidth: Number(widthSelect.value) });
    const styleSelect = lineRow.createEl("select", { cls: "ob-bone-inspector-select" });
    for (const [value, text] of [["solid", "实线"], ["dashed", "虚线"], ["dotted", "点线"]] as const) {
      styleSelect.createEl("option", { text, value });
    }
    styleSelect.value = firstCustom?.strokeStyle ?? "solid";
    styleSelect.onchange = () =>
      this.renderer?.applyStyle(ids, { strokeStyle: styleSelect.value as "solid" | "dashed" | "dotted" });

    const opacityRow = this.inspectorRow(el, "不透明度");
    const opacity = opacityRow.createEl("input", { type: "range", cls: "ob-bone-inspector-range" });
    opacity.min = "10";
    opacity.max = "100";
    opacity.value = String(firstCustom?.opacity ?? cardStyle?.opacity ?? 100);
    opacity.oninput = () => this.renderer?.applyStyle(ids, { opacity: Number(opacity.value) });

    // Text colour is stored on `cardStyles[id].text`, so it also drives the
    // name printed inside the black-logo area after a reload.
    const textColor = firstCustom?.color ?? cardStyle?.text ?? firstNode?.theme?.text ?? "#ffffff";
    const textColorRow = this.inspectorRow(el, "文字颜色");
    const textColorInput = textColorRow.createEl("input", { type: "color", cls: "ob-bone-color-input" });
    textColorInput.value = /^#[0-9a-f]{6}$/i.test(textColor) ? textColor : "#ffffff";
    textColorInput.oninput = () => this.renderer?.applyStyle(ids, { textColor: textColorInput.value });
    const textSwatches = el.createDiv({ cls: "ob-bone-swatches" });
    for (const color of TEXT_SWATCHES) {
      textSwatches.createEl("button", { cls: "ob-bone-swatch", title: color }).style.background = color;
      (textSwatches.lastElementChild as HTMLButtonElement).onclick = () => {
        textColorInput.value = color;
        this.renderer?.applyStyle(ids, { textColor: color });
      };
    }

    const fontValue = firstCustom?.fontFamily ?? cardStyle?.fontFamily ?? "";
    const familyRow = this.inspectorRow(el, "字体");
    const familySelect = familyRow.createEl("select", { cls: "ob-bone-inspector-select" });
    for (const option of FONT_OPTIONS) {
      familySelect.createEl("option", { text: option.label, value: option.value });
    }
    if (fontValue && !FONT_OPTIONS.some((option) => option.value === fontValue)) {
      familySelect.createEl("option", { text: fontValue, value: fontValue });
    }
    familySelect.value = fontValue;
    familySelect.onchange = () => this.renderer?.applyStyle(ids, { fontFamily: familySelect.value });

    const fontRow = this.inspectorRow(el, "字号");
    const font = fontRow.createEl("input", { type: "number", cls: "ob-bone-inspector-num" });
    font.min = "10";
    font.max = "48";
    font.value = String(firstCustom?.fontSize ?? cardStyle?.fontSize ?? 16);
    font.onchange = () => this.renderer?.applyStyle(ids, { fontSize: Number(font.value) });

    // ---- actions ------------------------------------------------------
    const actions = el.createDiv({ cls: "ob-bone-inspector-actions" });
    const action = (label: string, run: () => void, title = "") => {
      const button = actions.createEl("button", { text: label, cls: "ob-bone-mini-btn", title: title || label });
      button.onclick = run;
    };
    action("编辑文字", () => this.renderer?.editSelectedText(), "单击卡片 / 回车编辑文字");
    action("复制", () => this.renderer?.copySelection(), "Ctrl+C");
    action("副本", () => this.renderer?.duplicateSelection(), "Ctrl+D");
    action("删除", () => this.renderer?.deleteSelection(), "Delete");
    action("置顶", () => this.renderer?.reorderSelection("front"));
    action("置底", () => this.renderer?.reorderSelection("back"));
    action("组合", () => this.groupSelection(false), "选中的自绘元素整体移动");
    action("取消组合", () => this.groupSelection(true));
    action("导出为库", () => this.exportSelectionAsLibrary(), "导出选中为 .excalidrawlib");

    if (ids.length > 1) {
      const alignTitle = el.createDiv({ cls: "ob-bone-inspector-sub", text: "对齐（多选）" });
      alignTitle.setCssProps({ "margin-top": "6px" });
      const alignRow = el.createDiv({ cls: "ob-bone-inspector-actions" });
      const alignModes: Array<[AlignMode, string]> = [
        ["left", "左"], ["centerH", "水平居中"], ["right", "右"],
        ["top", "上"], ["centerV", "垂直居中"], ["bottom", "下"],
      ];
      for (const [mode, label] of alignModes) {
        alignRow.createEl("button", { text: label, cls: "ob-bone-mini-btn" }).onclick =
          () => this.renderer?.alignSelection(mode);
      }
    }
  }

  private inspectorRow(parent: HTMLElement, label: string): HTMLElement {
    const row = parent.createDiv({ cls: "ob-bone-inspector-row" });
    row.createSpan({ cls: "ob-bone-inspector-label", text: label });
    const control = row.createDiv({ cls: "ob-bone-inspector-control" });
    return control;
  }

  // --------------------------------------------------------- context menu

  private closeContextMenu(): void {
    if (this.contextMenuDismiss) {
      document.removeEventListener("mousedown", this.contextMenuDismiss, true);
      this.contextMenuDismiss = null;
    }
    this.contextMenuEl?.remove();
    this.contextMenuEl = null;
  }

  private showContextMenu(event: MouseEvent, ids: string[]): void {
    this.closeContextMenu();
    const menu = document.body.createDiv({ cls: "ob-bone-context-menu" });
    menu.style.left = `${Math.min(event.clientX, window.innerWidth - 220)}px`;
    menu.style.top = `${Math.min(event.clientY, window.innerHeight - 340)}px`;
    this.contextMenuEl = menu;
    const add = (label: string, run: () => void, disabled = false) => {
      const item = menu.createEl("button", { text: label, cls: "ob-bone-context-item" });
      item.disabled = disabled;
      item.onclick = () => {
        this.closeContextMenu();
        run();
      };
    };
    add("编辑文字", () => this.renderer?.editSelectedText(), ids.length !== 1);
    add("复制  Ctrl+C", () => this.renderer?.copySelection(), !ids.length);
    add("粘贴  Ctrl+V", () => this.paste(), false);
    add("创建副本  Ctrl+D", () => this.renderer?.duplicateSelection(), !ids.length);
    menu.createEl("div", { cls: "ob-bone-context-sep" });
    add("全选  Ctrl+A", () => this.renderer?.selectAll());
    add("置于顶层", () => this.renderer?.reorderSelection("front"), !ids.length);
    add("置于底层", () => this.renderer?.reorderSelection("back"), !ids.length);
    add("组合", () => this.groupSelection(false), ids.length < 2);
    add("取消组合", () => this.groupSelection(true), !ids.length);
    menu.createEl("div", { cls: "ob-bone-context-sep" });
    add("导出选中为 .excalidrawlib", () => this.exportSelectionAsLibrary(), !ids.length);
    add("删除  Delete", () => this.renderer?.deleteSelection(), !ids.length);
    menu.createEl("div", { cls: "ob-bone-context-sep" });
    add("适应画布", () => {
      const { width, height } = this.stageSize();
      this.renderer?.fit(width, height);
    });
    add("恢复删除的卡片", () => this.restoreDeletedCards());
    window.setTimeout(() => {
      const dismiss = (mouseEvent: MouseEvent) => {
        if (!menu.contains(mouseEvent.target as Node)) this.closeContextMenu();
      };
      this.contextMenuDismiss = dismiss;
      document.addEventListener("mousedown", dismiss, true);
    }, 0);
  }

  private stageSize(): { width: number; height: number } {
    return {
      width: this.renderHost.clientWidth || 1200,
      height: this.renderHost.clientHeight || 800,
    };
  }

  /** Resolve an image path to a vault resource URL, narrowing the file type safely. */
  private resolveResourcePath(path: string): string | null {
    if (/^(data:|https?:|app:)/i.test(path)) return path;
    const file = this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile ? this.app.vault.getResourcePath(file) : null;
  }

  /** Edit this document's canvas background (falls back to the global default). */
  private openBackgroundModal(): void {
    if (!this.data) return;
    this.data.layout ??= emptyLayout();
    const applied =
      this.data.layout.background ?? { ...(this.plugin.settings.defaultBackground ?? {}) };
    const modal = new BackgroundModal(this.app, applied, (background, applyGlobally) => {
      if (applyGlobally) {
        this.plugin.settings.defaultBackground = background;
        void this.plugin.saveSettings();
      } else {
        this.data!.layout!.background = background;
        void this.plugin.persistViewQuiet(this);
      }
      this.renderer?.setBackground(background, (path) => this.resolveResourcePath(path));
    });
    modal.open();
  }

  // ------------------------------------------------------------- menu layout

  /** Make one toolbar item draggable and drop-reorderable. */
  private enableMenuDrag(button: HTMLElement): void {
    button.draggable = true;
    button.addEventListener("dragstart", (event) => {
      button.addClass("is-dragging");
      event.dataTransfer?.setData("text/plain", button.dataset.menuId ?? "");
    });
    button.addEventListener("dragend", () => {
      button.removeClass("is-dragging");
      const toolbar = button.closest<HTMLElement>(".ob-bone-toolbar");
      if (!toolbar) return;
      const order = Array.from(
        toolbar.querySelectorAll<HTMLElement>("[data-menu-id]"),
      )
        .map((element) => element.dataset.menuId)
        .filter((id): id is string => Boolean(id));
      void this.plugin.setEditorPanelOrder(order);
    });
    button.addEventListener("dragover", (event) => {
      const dragged = this.contentEl.querySelector<HTMLElement>(
        ".ob-bone-toolbar button.is-dragging",
      );
      if (!dragged || dragged === button) return;
      event.preventDefault();
      const rect = button.getBoundingClientRect();
      const vertical =
        this.plugin.settings.editorPanelPosition === "left" ||
        this.plugin.settings.editorPanelPosition === "right";
      const before = vertical
        ? event.clientY < rect.top + rect.height / 2
        : event.clientX < rect.left + rect.width / 2;
      button.parentElement?.insertBefore(dragged, before ? button : button.nextSibling);
    });
  }

  /** Append saved toolbar items first; new/unknown items keep their default order. */
  private applyToolbarOrder(toolbar: HTMLElement): void {
    const order = this.plugin.settings.editorPanelOrder ?? [];
    const items = Array.from(toolbar.querySelectorAll<HTMLElement>("[data-menu-id]"));
    const ordered: HTMLElement[] = [];
    for (const id of order) {
      const item = items.find((entry) => entry.dataset.menuId === id);
      if (item && !ordered.includes(item)) ordered.push(item);
    }
    for (const item of items) if (!ordered.includes(item)) ordered.push(item);
    for (const item of ordered) toolbar.appendChild(item);
  }

  // ------------------------------------------------------------- render

  private renderAll(): void {
    const savedSelection = [...this.selection];
    this.closeContextMenu();
    this.renderer?.destroy();
    this.contentEl.empty();
    this.contentEl.addClass("ob-bone-view");
    const editorPos = this.plugin.settings.editorPanelPosition ?? "top";
    this.contentEl.setAttribute("data-editor-pos", editorPos);
    // The whole editing menu (tools, actions, hint) is one bar so a single
    // `order` rule can move it to any of the four canvas edges.
    const collapsed = this.plugin.settings.editorPanelHidden ?? false;
    const editorBar = this.contentEl.createDiv({ cls: "ob-bone-editor-bar" });
    editorBar.toggleClass("is-collapsed", collapsed);

    if (collapsed) {
      const handle = editorBar.createEl("button", {
        cls: "ob-bone-menu-handle",
        text: "≡",
        title: "展开编辑菜单（命令：Editor panel: toggle edge-hidden menu）",
      });
      handle.onclick = () => void this.plugin.setEditorPanelHidden(false);
    } else {
      const toolbar = editorBar.createDiv({ cls: "ob-bone-toolbar" });

      const addButton = (
        id: string,
        label: string,
        onClick: () => void,
        title = "",
        cls = "",
      ) => {
        const button = toolbar.createEl("button", { text: label, title: title || label, cls });
        button.dataset.menuId = id;
        button.onclick = onClick;
        this.enableMenuDrag(button);
        return button;
      };

    const tools: Array<{ id: RenderTool; label: string; title: string }> = [
      { id: "select", label: "↖ 选择", title: "选择 / 框选 (V)" },
      { id: "pan", label: "✋ 平移", title: "平移 (H，或按住空格拖动)" },
      { id: "rectangle", label: "▭ 矩形", title: "绘制矩形 (R)" },
      { id: "ellipse", label: "◯ 椭圆", title: "绘制椭圆 (O)" },
      { id: "diamond", label: "◇ 菱形", title: "绘制菱形 (D)" },
      { id: "arrow", label: "→ 箭头", title: "绘制箭头 (A)" },
      { id: "line", label: "／ 直线", title: "绘制直线 (L)" },
      { id: "text", label: "T 文字", title: "添加文字 (T)" },
      { id: "eraser", label: "⌫ 橡皮", title: "擦除（点选或拖过元素，E）" },
    ];
    for (const tool of tools) {
      const button = toolbar.createEl("button", {
        text: tool.label,
        title: tool.title,
        cls: "ob-bone-tool-btn",
      });
      button.setAttribute("data-tool", tool.id);
      button.dataset.menuId = `tool:${tool.id}`;
      button.toggleClass("is-active", tool.id === this.currentTool);
      button.onclick = () => this.setTool(tool.id);
      this.enableMenuDrag(button);
    }
    addButton("action:undo", "↶ 撤销", () => this.undo(), "撤销 (Ctrl+Z)");
    addButton("action:redo", "↷ 重做", () => this.redo(), "重做 (Ctrl+Shift+Z)");
    addButton("action:select-all", "全选", () => this.renderer?.selectAll(), "全选 (Ctrl+A)");
    addButton("action:delete", "删除", () => this.renderer?.deleteSelection(), "删除选中 (Delete)");
    addButton("action:copy", "复制", () => this.renderer?.copySelection(), "复制 (Ctrl+C)");
    addButton("action:paste", "粘贴", () => this.paste(), "粘贴 (Ctrl+V)");
    addButton("action:duplicate", "副本", () => this.renderer?.duplicateSelection(), "创建副本 (Ctrl+D)");
    addButton("action:library", "素材库", () => this.openLibraryPicker(), "插入内置图标或已导入的 .excalidrawlib 素材");
    addButton("action:import-lib", "导入 .excalidrawlib", () => this.importLibraryFile(), "选择 .excalidrawlib 文件导入素材");
    addButton("action:export-lib", "导出选中为库", () => this.exportSelectionAsLibrary(), "把选中/全部自绘元素导出为 .excalidrawlib");
    addButton("action:background", "背景", () => this.openBackgroundModal(), "设置画布背景色 / 背景图片 / 网格");

    addButton(
      "action:shape",
      this.data?.meta.shape === "converge" ? "推演型 ←" : "汇聚型 →",
      () => this.switchShape(),
      "切换鱼头方向",
    );
    addButton("action:trim-spine", "截短主轴", () => this.trimSpine(), "把主轴末端收回到最后一个大刺之后，去掉拖动后残留的长主轴");
    addButton("action:restore-spine", "恢复主轴", () => this.restoreSpine(), "恢复自动计算的完整主轴长度");
    addButton("action:new", "＋ 新建", () => this.plugin.openGenerate(), "新建鱼骨文档（可选择空白文档或直接生成）");
    addButton("action:axes", "编辑轴条件", () => this.openAxisPicker());
    addButton("action:add-axis", "+ 新增子轴", () => this.addSubAxis());
    addButton("action:regenerate", "重新生成", () => this.regenerate());
    if (this.isSingleDoc()) {
      addButton("action:reparse", "↻ 重新解析文档", () => this.reparseSingleDoc(), "按当前文档行文顺序重新生成鱼骨图");
    }
    addButton("action:restore-cards", "恢复删除的卡片", () => this.restoreDeletedCards(), "找回所有被删除的卡片");
    addButton("action:zoom-in", "＋ 放大", () => {
      const { width, height } = this.stageSize();
      this.renderer?.zoomBy(1.2, width, height);
    }, "放大");
    addButton("action:zoom-out", "－ 缩小", () => {
      const { width, height } = this.stageSize();
      this.renderer?.zoomBy(1 / 1.2, width, height);
    }, "缩小");
    addButton("action:fit", "适应画布", () => {
      const { width, height } = this.stageSize();
      this.renderer?.fit(width, height);
    }, "缩放到适合窗口");
    addButton("action:zoom-reset", "100%", () => this.renderer?.resetViewport(), "复位缩放");
    addButton("action:reset-view", "重置视图", () => this.resetLayout(), "清除拖动，恢复平行大骨与自动布局");
    addButton("action:export-png", "导出 PNG", () => void this.plugin.exportPNG(this));
    addButton("action:export-pdf", "导出 PDF", () => void this.plugin.exportPDF(this));
    addButton("action:export-excalidraw", "导出 .excalidraw", () => void this.plugin.exportExcalidraw(this));
    if (this.plugin.isExcalidrawEnabled()) {
      addButton(
        "action:open-excalidraw",
        "用 Excalidraw 打开",
        () => void this.plugin.openInExcalidraw(this.sourcePath),
        "在 Excalidraw 视图中编辑同一文件（默认仍由 Auto-Fishbone 打开）",
      );
    }
    addButton("action:open-source", "打开源文件", () => void this.plugin.openSourceFile(this.sourcePath));
    addButton("menu:hide", "≡ 隐藏菜单", () => void this.plugin.setEditorPanelHidden(true), "把编辑菜单收到画布边缘");

    this.applyToolbarOrder(toolbar);
    }
    // Help text is a dismissible reminder, not a permanent bar taking a row.
    if (this.data && !this.helpReminderShown) {
      this.helpReminderShown = true;
      new Notice(
        "编辑提示：单击卡片编辑/调大小 · 双击卡片打开文档 · 选中鱼头/起点可调 LOGO 缩放与名称字体/颜色 · 拖动大刺沿主轴移动 · 拖动主轴橙色末端截短长主轴 · 素材库选中后在画布单击放置 · 右键更多",
        12000,
      );
    }

    if (!this.data) {
      editorBar.createEl("p", {
        cls: "ob-bone-hint",
        text: "尚未生成鱼骨图。执行命令「Auto-Fishbone: New fishbone」开始。",
      });
      return;
    }

    const body = this.contentEl.createDiv({ cls: "ob-bone-body" });
    this.renderHost = body.createDiv({ cls: "ob-bone-render-host" });
    this.inspectorEl = body.createDiv({ cls: "ob-bone-inspector is-hidden" });
    const model = new LayoutEngine().compute(this.data, this.plugin.settings.showLinkLines);
    this.model = model;
    const savedViewport = this.data.layout?.viewport as Viewport | undefined;
    this.renderer = new FishboneRenderer();
    const stage = this.renderer.render(
      this.renderHost,
      model,
      {
        onNodeMove: (id, x, y) => {
          if (!this.data) return;
          this.data.layout ??= emptyLayout();
          this.data.layout.positions[id] = { x, y };
          void this.plugin.persistViewQuiet(this);
        },
        onNodesMove: (moves) => {
          if (!this.data) return;
          this.data.layout ??= emptyLayout();
          for (const move of moves) this.data.layout.positions[move.id] = { x: move.x, y: move.y };
          void this.plugin.persistViewQuiet(this);
        },
        onNodeEdit: (id, label, summary) => {
          if (!this.data) return;
          this.pushUndo();
          this.data.layout ??= emptyLayout();
          if (id === "heading") this.data.meta.topic = label;
          this.data.layout.texts[id] = { label, summary };
          void this.plugin.persistViewQuiet(this);
        },
        onNodeDelete: (id) => this.deleteMany([id]),
        onNodeClick: (sourceNoteId) => this.plugin.openNote(sourceNoteId),
        onLinkHover: (event, sourceNoteId, targetEl) => {
          this.app.workspace.trigger("hover-link", {
            event,
            source: "ob-bone",
            hoverParent: this,
            targetEl,
            linktext: sourceNoteId,
            sourcePath: this.sourcePath,
          });
        },
        onViewportChange: (zoom, panX, panY) => {
          if (!this.data) return;
          this.data.layout ??= emptyLayout();
          this.data.layout.viewport = { zoom, panX, panY };
        },
        onCustomAdd: (element) => this.addManyCustom([element]),
        onCustomAddMany: (elements) => this.addManyCustom(elements),
        onCustomChange: (id, changes) => {
          if (!this.data) return;
          this.data.layout ??= emptyLayout();
          const target = this.data.layout.customElements?.find((el) => el.id === id);
          if (target) Object.assign(target, changes);
          void this.plugin.persistViewQuiet(this);
        },
        onCustomChangeMany: (changes) => {
          if (!this.data) return;
          this.data.layout ??= emptyLayout();
          const list = (this.data.layout.customElements ??= []);
          for (const change of changes) {
            const target = list.find((el) => el.id === change.id);
            if (target) Object.assign(target, change.changes);
          }
          void this.plugin.persistViewQuiet(this);
        },
        onCustomDelete: (id) => this.deleteMany([id]),
        onToolChange: (tool) => this.setTool(tool),
        onUndo: () => this.undo(),
        onRedo: () => this.redo(),
        onSelectionChange: (ids) => {
          this.selection = ids;
          this.updateInspector(ids);
        },
        onDeleteMany: (ids) => this.deleteMany(ids),
        onDuplicate: (ids) => this.duplicate(ids),
        onCopy: (ids) => this.copy(ids),
        onPaste: (at) => this.paste(at),
        onContextMenu: (event, ids) => this.showContextMenu(event, ids),
        onReorder: (ids, to) => this.reorder(ids, to),
        onStyleChange: (ids, patch) => this.styleChange(ids, patch),
        onResizeNodes: (sizes) => this.resizeNodes(sizes),
        onLogoScale: (scale) => this.setLogoScale(scale),
        onLabelRectChange: (rect) => {
          this.styleChange(["heading"], { labelRect: rect });
          if (this.selection.includes("heading")) this.updateInspector(this.selection);
        },
        onSpineEndChange: (x) => this.setSpineEnd(x),
        onStampPlace: (spec, at) => this.insertLibraryItem(spec, at),
        onGestureStart: () => this.pushUndo(),
        onStyleStart: () => this.pushStyleUndo(),
      },
      this.plugin.settings.nodeJump,
      savedViewport,
    );
    this.renderer.setDrawDefaults({
      color: this.plugin.settings.defaultStrokeColor ?? "#1e1e1e",
      fill: this.plugin.settings.defaultFillColor ?? "transparent",
      strokeWidth: this.plugin.settings.defaultStrokeWidth ?? 2,
    });
    const resolvedBackground =
      this.data.layout?.background ?? this.plugin.settings.defaultBackground ?? {};
    this.renderer.setBackground(resolvedBackground, (path) => this.resolveResourcePath(path));
    this.renderer.setTool(this.currentTool);
    this.renderer.setCustom(this.data.layout?.customElements ?? []);
    this.renderer.setSelection(savedSelection);

    if (!model.nodes.some((node) => node.kind === "item")) {
      stage.createDiv({
        cls: "ob-bone-empty-hint",
        text: "还没有筛选结果。点击「编辑轴条件」配置主轴 / 子轴，或「+ 新增子轴」，再点「重新生成」。也可直接从「素材库」插入图形开始绘制。",
      });
    }
  }
}

/** Library picker: built-in icons first, then every imported .excalidrawlib. */
class LibraryPickerModal extends Modal {
  constructor(
    app: App,
    private logos: LibraryItemSpec[],
    private builtins: LibraryItemSpec[],
    private libraries: Record<string, LibraryItemSpec[]>,
    private onPick: (spec: LibraryItemSpec) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "素材库" });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "每个素材都显示了图形预览。选中后关闭本窗口，在画布上单击即可把该素材绘制到指定位置（可连续放置，按 Esc 取消）。",
    });

    const section = (title: string, items: LibraryItemSpec[]) => {
      contentEl.createEl("h3", { text: `${title}（${items.length}）` });
      const grid = contentEl.createDiv({ cls: "ob-bone-icon-grid" });
      for (const spec of items) {
        const button = grid.createEl("button", {
          cls: "ob-bone-icon-item",
          title: `${spec.name} · ${spec.elements.length} 个图元 · 选中后在画布单击放置`,
        });
        button.appendChild(libraryThumbnailSvg(spec.elements, 56));
        button.createEl("span", { text: spec.name });
        button.createEl("small", { text: `${spec.elements.length} 图元` });
        button.onclick = () => {
          this.onPick(spec);
          this.close();
        };
      }
    };

    if (this.logos.length) section("结构 LOGO", this.logos);
    section("内置图标", this.builtins);
    for (const [name, items] of Object.entries(this.libraries)) {
      if (items?.length) section(name, items);
    }
    if (!Object.values(this.libraries).some((items) => items?.length)) {
      contentEl.createEl("p", {
        cls: "ob-bone-hint",
        text: "还没有导入的素材库。点击工具栏「导入 .excalidrawlib」选择一个库文件，或在设置页导入。",
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

import type { CanvasBackground } from "../model/types";

/** Modal for configuring the canvas background (colour, image, mode, grid). */
class BackgroundModal extends Modal {
  private draft: CanvasBackground;
  private applyGlobally = false;

  constructor(
    app: App,
    initial: CanvasBackground,
    private onApply: (background: CanvasBackground, applyGlobally: boolean) => void,
  ) {
    super(app);
    this.draft = { ...initial };
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "画布背景" });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "整个视图区域都是编辑区。默认无背景、跟随 Obsidian 主题；可在此设置背景色或图片。",
    });

    new Setting(contentEl)
      .setName("背景颜色")
      .setDesc("CSS 颜色值；留空表示不覆盖主题。")
      .addText((text) => {
        text.setPlaceholder("#ffffff 或 rgba(255,255,255,0.9)");
        text.setValue(this.draft.color ?? "");
        text.onChange((value) => (this.draft.color = value.trim() || undefined));
      });

    const imageFiles = this.app.vault
      .getFiles()
      .filter((file) => /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(file.extension))
      .map((file) => file.path);
    new Setting(contentEl)
      .setName("背景图片")
      .setDesc("库内图片路径、data URI 或 http(s) 链接。")
      .addText((text) => {
        text.setPlaceholder("Auto-Fishbone/bg.png");
        text.setValue(this.draft.image ?? "");
        (text.inputEl as HTMLInputElement).setAttribute("list", "ob-bone-bg-images");
        text.onChange((value) => (this.draft.image = value.trim() || undefined));
        const list = contentEl.createEl("datalist", { attr: { id: "ob-bone-bg-images" } });
        for (const path of imageFiles) list.createEl("option", { attr: { value: path } });
      });

    new Setting(contentEl)
      .setName("图片填充")
      .addDropdown((dropdown) => {
        dropdown.addOptions({
          cover: "铺满 (cover)",
          contain: "适应 (contain)",
          stretch: "拉伸 (stretch)",
          tile: "平铺 (tile)",
        });
        dropdown.setValue(this.draft.mode ?? "cover");
        dropdown.onChange((value) => (this.draft.mode = value as CanvasBackground["mode"]));
      });

    new Setting(contentEl)
      .setName("图片透明度")
      .setDesc("0–100，只影响图片，不影响背景色。")
      .addSlider((slider) => {
        slider.setLimits(0, 100, 5);
        slider.setValue(this.draft.imageOpacity ?? 100);
        slider.setDynamicTooltip();
        slider.onChange((value) => (this.draft.imageOpacity = value));
      });

    new Setting(contentEl)
      .setName("点阵网格")
      .setDesc("在背景上叠加一层浅色点阵，默认关闭。")
      .addToggle((toggle) => {
        toggle.setValue(this.draft.grid ?? false);
        toggle.onChange((value) => (this.draft.grid = value));
      });

    new Setting(contentEl)
      .setName("应用到所有文档")
      .setDesc("开启则保存为全局默认背景；否则只作用于当前鱼骨文档。")
      .addToggle((toggle) => {
        toggle.setValue(false);
        toggle.onChange((value) => (this.applyGlobally = value));
      });

    const buttons = contentEl.createDiv({ cls: "ob-bone-modal-buttons" });
    buttons.createEl("button", { text: "取消" }).onclick = () => this.close();
    buttons.createEl("button", { cls: "mod-cta", text: "应用" }).onclick = () => {
      this.onApply({ ...this.draft }, this.applyGlobally);
      this.close();
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

interface AxisEntry {
  label: string;
  group: FilterGroup;
  onSave: (group: FilterGroup) => void;
}

class AxisPickModal extends Modal {
  constructor(app: App, private axes: AxisEntry[]) {
    super(app);
  }

  onOpen(): void {
    this.contentEl.empty();
    this.contentEl.createEl("h2", { text: "选择要编辑的轴" });
    for (const axis of this.axes) {
      const button = this.contentEl.createEl("button", {
        text: `${axis.label} · ${axis.group.name}`,
      });
      button.onclick = () => {
        new AxisConfigModal(this.app, axis.group, axis.onSave).open();
        this.close();
      };
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
