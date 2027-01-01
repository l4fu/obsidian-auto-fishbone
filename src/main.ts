import {
  FileView,
  Notice,
  Plugin,
  TFile,
  type Menu,
  type WorkspaceLeaf,
} from "obsidian";
import { AxisManager } from "./core/AxisManager";
import { DataCollector } from "./core/DataCollector";
import { DatabaseFishbone } from "./core/DatabaseFishbone";
import { filterPropertyNames, isBaseFile, parseBase } from "./core/BaseQuery";
import { parseNoteToFishbone } from "./core/DocumentFishbone";
import { FieldMapper } from "./core/FieldMapper";
import { LinkResolver } from "./core/LinkResolver";
import { StructureBuilder } from "./core/StructureBuilder";
import { StructureValidator } from "./core/StructureValidator";
import { TimeExtractor } from "./core/TimeExtractor";
import { Exporter } from "./export/Exporter";
import {
  clampSpread,
  createDefaultRequest,
  DEFAULT_SETTINGS,
  DEFAULT_SPREAD,
  matchesAutoOpenSuffix,
  normalizeLayout,
  spreadFromDensity,
  type EditorPanelPosition,
  type FishboneData,
  type FishboneRequest,
  type PluginSettings,
} from "./model/types";
import { layoutToExcalidraw } from "./storage/ExcalidrawElements";
import { serializeIconLibrary } from "./storage/IconLibrary";
import { ExcalidrawStore } from "./storage/ExcalidrawStore";
import { LayoutEngine } from "./render/LayoutEngine";
import { FishboneView, FISHBONE_VIEW_TYPE } from "./ui/FishboneView";
import { DatabaseFishboneModal } from "./ui/DatabaseFishboneModal";
import { GenerateModal } from "./ui/GenerateModal";
import { SettingsTab } from "./ui/SettingsTab";
import { StructureEditorModal } from "./ui/StructureEditorModal";

/**
 * Delay before converting restored Markdown leaves to fishbone views. Gives
 * Obsidian and Excalidraw enough time to finish their own deferred layout work.
 */
const FISHBONE_RESTORE_SETTLE_MS = 600;

export default class ObBonePlugin extends Plugin {
  declare settings: PluginSettings;

  private axisManager!: AxisManager;
  private builder!: StructureBuilder;
  private validator = new StructureValidator();
  private store!: ExcalidrawStore;
  private suppressAutoOpen = false;
  private cleaningSidebar = false;
  private backupTimer: number | null = null;
  /** True from plugin load until the initial workspace restore has settled. */
  private startupRestoring = true;
  /** Paths currently being switched, to dedupe file-open + onLayoutReady. */
  private autoOpenInFlight = new Set<string>();

  async onload(): Promise<void> {
    // Register the view SYNCHRONOUSLY, before any await. Obsidian restores
    // saved workspace leaves while plugins are still loading. A view type that
    // is not registered at that moment becomes a "deferred view"; if another
    // heavy plugin (Excalidraw) is restoring at the same time, the deferred
    // load times out ("Failed to load deferred view Error: Timeout") and
    // Obsidian then force-closes the half-loaded leaf, producing the core-side
    // `e.instanceOf is not a function` crash. Registering first removes the race.
    this.registerView(FISHBONE_VIEW_TYPE, (leaf) => new FishboneView(leaf, this));

    await this.loadSettings();
    this.initServices();
    // Let the core Page Preview plugin render previews for card links.
    this.registerHoverLinkSource("ob-bone", { display: "Auto-Fishbone", defaultMod: false });

    // Route files whose name ends with the configured suffix (default fishidone.md)
    // to the fishbone view instead of the plain Markdown editor.
    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        if (this.suppressAutoOpen || this.startupRestoring) return;
        if (!(file instanceof TFile)) return;
        if (!this.shouldAutoOpen(file)) return;
        void this.autoOpenFishboneFile(file);
      }),
    );

    // Convert files restored by the saved layout into fishbone views, but only
    // AFTER the workspace is fully settled. Doing this inside onLayoutReady
    // races the restoration of other plugins' deferred views (notably
    // Excalidraw), which is what produced the startup timeout + forceClose
    // crash. Waiting also lets Excalidraw finish claiming its own leaf so we
    // never fight it for the same tab.
    this.app.workspace.onLayoutReady(() => {
      window.setTimeout(() => {
        this.startupRestoring = false;
        this.closeSidebarFishboneLeaves();
        this.app.workspace.iterateAllLeaves((leaf) => {
          if (!this.isMainAreaLeaf(leaf)) return;
          // Skip leaves already restored as either plugin's view: rebuilding
          // their view state is the exact switch that triggers the race.
          const type = leaf.view?.getViewType?.();
          if (type === FISHBONE_VIEW_TYPE || type === "excalidraw") return;
          const file = leaf.view instanceof FileView ? leaf.view.file : null;
          if (file && this.shouldAutoOpen(file)) void this.autoOpenFishboneFile(file);
        });
      }, FISHBONE_RESTORE_SETTLE_MS);
    });

    this.addRibbonIcon("git-branch", "Auto-Fishbone: New fishbone", () => {
      this.openGenerate();
    });

    // A fishbone view is a main-area document view. If a saved layout (or a
    // manual drag) puts one in a sidebar, close it so it is never shown twice.
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        // Never detach leaves while the saved layout is still being restored:
        // detach -> forceClose on a deferred view is what throws inside
        // Obsidian core (`e.instanceOf is not a function`).
        if (this.startupRestoring) return;
        window.setTimeout(() => this.closeSidebarFishboneLeaves(), 0);
      }),
    );

    this.addCommand({
      id: "new-fishbone",
      name: "New fishbone",
      callback: () => this.openGenerate(),
    });
    this.addCommand({
      id: "new-empty-fishbone",
      name: "New empty fishbone document",
      callback: () => void this.createEmptyFishbone(),
    });
    this.addCommand({
      id: "edit-last-structure",
      name: "Edit last structure",
      callback: () => void this.editLast(),
    });
    this.addCommand({
      id: "edit-axis-conditions",
      name: "Edit axis conditions",
      callback: () => this.getActiveView()?.openAxisPicker(),
    });
    this.addCommand({
      id: "add-subaxis",
      name: "Add sub-axis",
      callback: () => this.getActiveView()?.addSubAxis(),
    });
    this.addCommand({
      id: "regenerate-structure",
      name: "Regenerate structure",
      callback: () => this.getActiveView()?.regenerate(),
    });
    this.addCommand({
      id: "switch-shape",
      name: "Switch shape",
      callback: () => this.getActiveView()?.switchShape(),
    });
    this.addCommand({
      id: "export-png",
      name: "Export PNG",
      callback: () => void this.exportPNG(this.getActiveView()),
    });
    this.addCommand({
      id: "export-pdf",
      name: "Export PDF",
      callback: () => void this.exportPDF(this.getActiveView()),
    });
    this.addCommand({
      id: "open-source-file",
      name: "Open source file",
      callback: () => void this.openSourceFile(this.settings.lastFilePath),
    });
    this.addCommand({
      id: "view-current-fishbone",
      name: "View current fishbone file",
      callback: () => void this.viewCurrentFishbone(),
    });
    this.addCommand({
      id: "reset-layout",
      name: "Reset layout",
      callback: () => this.getActiveView()?.resetLayout(),
    });
    this.addCommand({
      id: "import-excalidrawlib",
      name: "Import .excalidrawlib library",
      callback: () => this.getActiveView()?.importLibraryFile(),
    });
    this.addCommand({
      id: "open-library-picker",
      name: "Insert from library (icons / .excalidrawlib)",
      callback: () => this.getActiveView()?.openLibraryPicker(),
    });
    this.addCommand({
      id: "export-selection-library",
      name: "Export selection as .excalidrawlib",
      callback: () => this.getActiveView()?.exportSelectionAsLibrary(),
    });
    this.addCommand({
      id: "delete-selection",
      name: "Delete selected elements",
      callback: () => this.getActiveView()?.deleteSelection(),
    });
    this.addCommand({
      id: "duplicate-selection",
      name: "Duplicate selected elements",
      callback: () => this.getActiveView()?.duplicateSelection(),
    });
    this.addCommand({
      id: "copy-selection",
      name: "Copy selected elements",
      callback: () => this.getActiveView()?.copySelection(),
    });
    this.addCommand({
      id: "paste-elements",
      name: "Paste elements",
      callback: () => this.getActiveView()?.pasteClipboard(),
    });
    this.addCommand({
      id: "select-all-elements",
      name: "Select all elements",
      callback: () => this.getActiveView()?.selectAllElements(),
    });
    this.addCommand({
      id: "restore-deleted-cards",
      name: "Restore deleted cards",
      callback: () => this.getActiveView()?.restoreDeletedCards(),
    });
    this.addCommand({
      id: "export-excalidraw",
      name: "Export .excalidraw file",
      callback: () => void this.exportExcalidraw(this.getActiveView()),
    });
    this.addCommand({
      id: "export-icon-library",
      name: "Export default icon library (.excalidrawlib)",
      callback: () => void this.exportIconLibrary(),
    });
    this.addCommand({
      id: "open-in-excalidraw",
      name: "Open current fishbone in Excalidraw",
      checkCallback: (checking) => {
        const path = this.getActiveView()?.getSourcePath() ?? "";
        if (!path || !this.isExcalidrawEnabled()) return false;
        if (!checking) void this.openInExcalidraw(path);
        return true;
      },
    });
    this.addCommand({
      id: "open-note-as-fishbone",
      name: "Open current note as fishbone (reading order)",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile) || !/\.md$/i.test(file.extension)) return false;
        if (!checking) void this.openNoteAsFishbone(file);
        return true;
      },
    });
    this.addCommand({
      id: "open-database-as-fishbone",
      name: "Open current database/base as fishbone (group by property)",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!(file instanceof TFile)) return false;
        const extension = (file.extension ?? file.path.split(".").pop() ?? "").toLowerCase();
        if (extension !== "base" && extension !== "md") return false;
        if (!checking) void this.openDatabaseAsFishbone(file);
        return true;
      },
    });
    this.addCommand({
      id: "refresh-single-doc",
      name: "Re-parse current note fishbone",
      checkCallback: (checking) => {
        const view = this.getActiveView();
        if (!view?.isSingleDoc()) return false;
        if (!checking) void this.refreshSingleDoc(view);
        return true;
      },
    });
    const panelPositions: Array<{ id: string; name: string; value: EditorPanelPosition }> = [
      { id: "editor-panel-top", name: "Editor panel: top", value: "top" },
      { id: "editor-panel-bottom", name: "Editor panel: bottom", value: "bottom" },
      { id: "editor-panel-left", name: "Editor panel: left", value: "left" },
      { id: "editor-panel-right", name: "Editor panel: right", value: "right" },
    ];
    for (const entry of panelPositions) {
      this.addCommand({
        id: entry.id,
        name: entry.name,
        callback: () => void this.setEditorPanelPosition(entry.value),
      });
    }
    this.addCommand({
      id: "editor-panel-toggle-hidden",
      name: "Editor panel: toggle edge-hidden menu",
      callback: () => void this.setEditorPanelHidden(!this.settings.editorPanelHidden),
    });
    this.addCommand({
      id: "editor-panel-reset-order",
      name: "Editor panel: reset menu item order",
      callback: () => void this.resetEditorPanelOrder(),
    });

    this.addCommand({
      id: "trim-spine",
      name: "Trim main spine to last bone",
      callback: () => this.getActiveView()?.trimSpine(),
    });
    this.addCommand({
      id: "restore-spine",
      name: "Restore full main spine",
      callback: () => this.getActiveView()?.restoreSpine(),
    });

    this.addSettingTab(new SettingsTab(this.app, this));

    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file) => {
        if (!(file instanceof TFile)) return;
        const extension = (file.extension ?? file.path.split(".").pop() ?? "").toLowerCase();
        if (extension !== "md" && extension !== "base") return;
        if (extension === "md") {
          menu.addItem((item) => {
            item
              .setTitle("在 Auto-Fishbone 中查看")
              .setIcon("git-branch")
              .onClick(() => void this.openFishboneFile(file));
          });
          menu.addItem((item) => {
            item
              .setTitle("按行文顺序打开为鱼骨图")
              .setIcon("list-tree")
              .onClick(() => void this.openNoteAsFishbone(file));
          });
        }
        menu.addItem((item) => {
          item
            .setTitle("按数据库列/属性打开为鱼骨图")
            .setIcon("table-2")
            .onClick(() => void this.openDatabaseAsFishbone(file));
        });
        if (extension === "md" && this.shouldAutoOpen(file) && this.isExcalidrawEnabled()) {
          menu.addItem((item) => {
            item
              .setTitle("用 Excalidraw 打开")
              .setIcon("pencil")
              .onClick(() => void this.openInExcalidraw(file.path));
          });
        }
      }),
    );
  }

  // Do not detach leaves in onunload: Obsidian restores a detached leaf to its
  // default location, which discards wherever the user moved the view. The app
  // tears down plugin views on its own during unload.

  async loadSettings(): Promise<void> {
    const loaded = (await this.loadData()) as Partial<PluginSettings> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, loaded ?? {});
    // Migrate the old three-tier default once; keep `layoutDensity` in the
    // saved object only as legacy data, never as the active setting.
    if (this.settings.layoutSpread === undefined) {
      this.settings.layoutSpread = this.settings.layoutDensity
        ? spreadFromDensity(this.settings.layoutDensity)
        : DEFAULT_SPREAD;
    }
    this.settings.layoutSpread = clampSpread(this.settings.layoutSpread);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  openNote(path: string): void {
    const file =
      this.app.vault.getAbstractFileByPath(path) ??
      this.app.metadataCache.getFirstLinkpathDest(path, this.settings.lastFilePath || "");
    if (!(file instanceof TFile)) {
      new Notice(`文档不存在：${path}`);
      return;
    }
    // Reuse an already open note tab; otherwise open a new tab so the fishbone
    // stays visible instead of being replaced.
    let existing: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((leaf) => {
      if (existing || !this.isMainAreaLeaf(leaf)) return;
      if (leaf.view instanceof FileView && leaf.view.file?.path === file.path) existing = leaf;
    });
    if (existing) {
      // setActiveLeaf is available since 0.16.3; revealLeaf would raise the
      // effective minAppVersion to 1.7.2 (obsidianmd/no-unsupported-api).
      this.app.workspace.setActiveLeaf(existing, { focus: true });
      return;
    }
    this.suppressAutoOpen = true;
    void this.app.workspace.getLeaf("tab").openFile(file).finally(() => {
      this.suppressAutoOpen = false;
    });
  }

  async openSourceFile(path: string): Promise<void> {
    if (!path) {
      new Notice("尚未关联源文件");
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`源文件不存在：${path}`);
      return;
    }
    // Opening the raw source file must not bounce back into the fishbone view.
    this.suppressAutoOpen = true;
    try {
      await this.app.workspace.getLeaf("tab").openFile(file);
    } finally {
      this.suppressAutoOpen = false;
    }
  }

  /** True when the Excalidraw plugin is installed and switched on. */
  isExcalidrawEnabled(): boolean {
    const plugins = (
      this.app as unknown as { plugins?: { enabledPlugins?: Set<string> } }
    ).plugins;
    return Boolean(plugins?.enabledPlugins?.has("obsidian-excalidraw-plugin"));
  }

  /**
   * Open the current diagram in Excalidraw's own view. Auto-Fishbone stays the
   * default (frontmatter `excalidraw-open-md: true` opts out of Excalidraw's
   * auto-hijack), so this is the explicit "edit in Excalidraw" path.
   */
  async openInExcalidraw(path: string): Promise<void> {
    if (!path) {
      new Notice("尚未关联鱼骨文件");
      return;
    }
    if (!this.isExcalidrawEnabled()) {
      new Notice("未启用 Excalidraw 插件");
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    this.suppressAutoOpen = true;
    try {
      const leaf = this.app.workspace.getLeaf("tab");
      await leaf.setViewState({
        type: "excalidraw",
        active: true,
        state: { file: path },
      });
      window.setTimeout(() => {
        this.suppressAutoOpen = false;
      }, 300);
    } catch (error) {
      this.suppressAutoOpen = false;
      new Notice(`无法用 Excalidraw 打开：${String(error)}`);
    }
  }

  /** Save the view's data, routing single-doc edits to plugin data (never the note). */
  private async saveViewData(view: FishboneView, data: FishboneData, path: string): Promise<void> {
    if (view.isSingleDoc()) {
      (this.settings.singleDocLayouts ??= {})[path] = JSON.stringify(data);
      await this.saveSettings();
      return;
    }
    if (path) {
      await this.store.save(data, path);
      this.rememberStructure(path, data);
    }
  }

  async persistView(view: FishboneView): Promise<void> {
    const data = view.getData();
    if (!data) return;
    const path = view.getSourcePath() || this.settings.lastFilePath;
    await this.saveViewData(view, data, path);
    view.redrawPublic();
  }

  /** Persist manual layout edits without redrawing (keeps drag/zoom state stable). */
  async persistViewQuiet(view: FishboneView): Promise<void> {
    const data = view.getData();
    if (!data) return;
    const path = view.getSourcePath() || this.settings.lastFilePath;
    await this.saveViewData(view, data, path);
  }

  async rebuildFromRequest(view: FishboneView, request: FishboneRequest): Promise<void> {
    this.initServices();
    const data = await this.builder.build(request);
    const warnings = this.validator.validate(data);
    if (warnings.length > 0) new Notice(`结构存在 ${warnings.length} 个校验提示，请检查`);
    view.setData(data, view.getSourcePath(), view.isSingleDoc() ? view.getSingleDocPath() : undefined);
    await this.saveViewData(view, data, view.getSourcePath() || this.settings.lastFilePath);
  }

  async exportPNG(view: FishboneView | null): Promise<void> {
    if (!view) {
      new Notice("请先打开鱼骨图");
      return;
    }
    const name = (view.getData()?.meta.topic ?? "fishbone").replace(/[\\/:*?"<>|]/g, "_");
    const ok = await Exporter.png(view.contentEl, name);
    new Notice(ok ? "PNG 已导出" : "PNG 导出失败");
  }

  async exportPDF(view: FishboneView | null): Promise<void> {
    if (!view) {
      new Notice("请先打开鱼骨图");
      return;
    }
    const name = (view.getData()?.meta.topic ?? "fishbone").replace(/[\\/:*?"<>|]/g, "_");
    const ok = Exporter.pdf(view.contentEl, name);
    new Notice(ok ? "已打开打印窗口，请另存为 PDF" : "PDF 导出失败，请允许弹出窗口");
  }

  /** Write a standard .excalidraw scene next to the source .md file. */
  async exportExcalidraw(view: FishboneView | null): Promise<void> {
    const data = view?.getData();
    if (!data) {
      new Notice("请先打开鱼骨图");
      return;
    }
    const source = view!.getSourcePath() || this.settings.lastFilePath;
    const basePath = source.replace(/\.md$/i, "") || "Auto-Fishbone/fishidone";
    const path = normalizePath(`${basePath}.excalidraw`);
    const scene = layoutToExcalidraw(
      new LayoutEngine().compute(data, this.settings.showLinkLines),
      data.layout?.customElements ?? [],
    );
    await this.writeTextFile(path, JSON.stringify(scene, null, 2));
    new Notice(`已导出 ${path}`);
  }

  /** Write the built-in icon library as an importable .excalidrawlib file. */
  async exportIconLibrary(): Promise<void> {
    const folder = (this.settings.storageFolder || "Auto-Fishbone").replace(/\\/g, "/");
    const path = normalizePath(`${folder}/auto-fishbone-icons.excalidrawlib`);
    await this.writeTextFile(path, serializeIconLibrary(this.settings.iconOverrides ?? {}));
    new Notice(`已导出图标库 ${path}（在 Excalidraw 中通过 Library → Import 导入）`);
  }

  /** Write any .excalidrawlib content into the configured storage folder. */
  async exportLibraryFile(fileName: string, content: string): Promise<void> {
    const folder = (this.settings.storageFolder || "Auto-Fishbone").replace(/\\/g, "/");
    const safeName = fileName.replace(/[\\/:*?"<>|]/g, "_");
    const path = normalizePath(`${folder}/${safeName}`);
    try {
      await this.writeTextFile(path, content);
      new Notice(`已导出素材库 ${path}（可在 Excalidraw 的 Library 中导入）`);
    } catch (error) {
      new Notice(`导出失败：${String(error)}`);
    }
  }

  private async writeTextFile(path: string, content: string): Promise<void> {
    const existing = this.app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) {
      await this.app.vault.modify(existing, content);
      return;
    }
    const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (folder && !this.app.vault.getAbstractFileByPath(folder)) {
      await this.app.vault.createFolder(folder);
    }
    await this.app.vault.create(path, content);
  }

  private initServices(): void {
    const collector = new DataCollector(this.app);
    this.axisManager = new AxisManager(collector);
    const timeExtractor = new TimeExtractor(this.app, this.settings.timeFields);
    const fieldMapper = new FieldMapper();
    const linkResolver = new LinkResolver(this.app);
    this.builder = new StructureBuilder(
      this.app,
      this.axisManager,
      timeExtractor,
      fieldMapper,
      linkResolver,
    );
    this.store = new ExcalidrawStore(this.app, () => ({
      folder: this.settings.storageFolder,
      fileNameTemplate: this.settings.fileNameTemplate,
    }));
  }

  openGenerate(): void {
    new GenerateModal(
      this.app,
      this.settings,
      (request) => {
        void this.generate(request);
      },
      undefined,
      (topic) => {
        void this.createEmptyFishbone(topic);
      },
    ).open();
  }

  /** Create a fishbone document with no axes yet, then fill in conditions later. */
  async createEmptyFishbone(topic = "未命名鱼骨图"): Promise<void> {
    this.initServices();
    const request = createDefaultRequest(topic || "未命名鱼骨图", this.settings);
    const notice = new Notice("正在创建空白鱼骨文档…", 0);
    try {
      const data = await this.builder.build(request);
      notice.hide();
      const file = await this.store.save(data);
      this.settings.lastFilePath = file.path;
      this.rememberStructure(file.path, data);
      await this.saveSettings();
      await this.openFishboneView(data, file.path);
      new Notice("已创建空白鱼骨文档，可继续配置筛选条件");
    } catch (error) {
      notice.hide();
      new Notice(`创建失败：${String(error)}`);
    }
  }

  private async generate(request: FishboneRequest): Promise<void> {
    this.initServices();
    const notice = new Notice("正在收集笔记并生成结构…", 0);
    try {
      const data = await this.builder.build(request);
      notice.hide();
      const warnings = this.validator.validate(data);
      new StructureEditorModal(this.app, data, warnings, (confirmed) => {
        void this.finalize(confirmed);
      }).open();
    } catch (error) {
      notice.hide();
      new Notice(`生成失败：${String(error)}`);
    }
  }

  private async finalize(data: FishboneData, targetPath?: string): Promise<void> {
    const file = await this.store.save(data, targetPath);
    this.settings.lastFilePath = file.path;
    this.rememberStructure(file.path, data);
    await this.saveSettings();
    await this.openFishboneView(data, file.path);
    new Notice("鱼骨图已生成并保存");
  }

  private async openFishboneView(data: FishboneData, path: string): Promise<void> {
    // Never reuse a sidebar leaf and never split the main area: one fishbone
    // view per document, in a normal tab.
    const leaves = this.app.workspace
      .getLeavesOfType(FISHBONE_VIEW_TYPE)
      .filter((leaf) => this.isMainAreaLeaf(leaf));
    const sameFile = leaves.find((leaf) => this.leafFilePath(leaf) === path);
    const leaf: WorkspaceLeaf =
      sameFile ?? leaves[0] ?? this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: FISHBONE_VIEW_TYPE,
      active: true,
      state: { file: path },
    });
    const view = leaf.view;
    if (view instanceof FishboneView) view.setData(data, path);
    this.detachDuplicateFishboneLeaves(path, leaf);
  }

  /**
   * Parse one note / base into fishbone data without touching the workspace.
   * Used both by the command that opens a view and by view hydration, so a
   * restored view can never re-enter the leaf-opening code path.
   */
  async buildSingleDocData(file: TFile, content?: string): Promise<FishboneData> {
    const text = content ?? (await this.app.vault.read(file));
    let data: FishboneData;
    const saved = this.settings.singleDocLayouts?.[file.path];
    if (isBaseFile(file) || isBaseFile(file.path)) {
      // The dialog already captured the chosen group/title/time columns; keep
      // that exact chart when the view is restored or reopened.
      if (saved) {
        try {
          return JSON.parse(saved) as FishboneData;
        } catch {
          /* parse with defaults below */
        }
      }
      const parsed = parseBase(text);
      const groupProperty =
        parsed.properties.find((key) =>
          /^(group|category|type|status|分类|分组|类型|状态)$/i.test(key),
        ) ??
        parsed.properties[0] ??
        filterPropertyNames(parsed)[0] ??
        "file.name";
      data = await new DatabaseFishbone(this.app).parse(
        file,
        text,
        { groupProperty, timeProperty: "file.ctime" },
        this.settings,
      );
    } else {
      data = parseNoteToFishbone(file.basename, file.path, text, {
        maxSections: this.settings.singleDocMaxSections ?? 12,
        maxBlocks: this.settings.singleDocMaxBlocks ?? 20,
        maxChars: this.settings.singleDocMaxChars ?? 60,
      });
    }
    if (saved) {
      try {
        const savedData = JSON.parse(saved) as FishboneData;
        if (savedData?.layout) data.layout = savedData.layout;
      } catch {
        /* ignore corrupt saved layout */
      }
    }
    return data;
  }

  /** Parse a note by reading order and open it as an editable, non-destructive fishbone. */
  async openNoteAsFishbone(file: TFile): Promise<void> {
    const data = await this.buildSingleDocData(file);
    // Seed the cache so the view's setState() hydrates from here instead of
    // re-parsing (and never calls back into this method recursively).
    (this.settings.singleDocLayouts ??= {})[file.path] = JSON.stringify(data);
    await this.saveSettings();
    const leaves = this.app.workspace
      .getLeavesOfType(FISHBONE_VIEW_TYPE)
      .filter((leaf) => this.isMainAreaLeaf(leaf));
    const sameFile = leaves.find((leaf) => this.leafFilePath(leaf) === file.path);
    const leaf: WorkspaceLeaf = sameFile ?? leaves[0] ?? this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: FISHBONE_VIEW_TYPE,
      active: true,
      state: { file: file.path, singleDoc: file.path },
    });
    const view = leaf.view;
    if (view instanceof FishboneView) view.setData(data, file.path, file.path);
    this.detachDuplicateFishboneLeaves(file.path, leaf);
    new Notice(
      isBaseFile(file)
        ? `已按属性生成 ${data.bones.length} 根大骨、${data.meta.sourceNoteCount} 条记录`
        : `已按行文顺序生成 ${data.bones.length} 根大骨、${data.meta.sourceNoteCount} 张卡片`,
    );
  }

  /** Open an Obsidian .base view or Markdown table, grouped by one property. */
  async openDatabaseAsFishbone(file: TFile): Promise<void> {
    const content = await this.app.vault.read(file);
    new DatabaseFishboneModal(this.app, file, content, this.settings, (data) => {
      void this.showDatabaseFishbone(file, data);
    }).open();
  }

  private async showDatabaseFishbone(file: TFile, data: FishboneData): Promise<void> {
    const saved = this.settings.singleDocLayouts?.[file.path];
    if (saved) {
      try {
        const savedData = JSON.parse(saved) as FishboneData;
        if (savedData.layout) data.layout = savedData.layout;
      } catch {
        /* ignore corrupt saved layout */
      }
    }
    // Store the chart with the columns chosen in the dialog so view hydration
    // does not fall back to different default columns.
    (this.settings.singleDocLayouts ??= {})[file.path] = JSON.stringify(data);
    await this.saveSettings();
    const leaves = this.app.workspace
      .getLeavesOfType(FISHBONE_VIEW_TYPE)
      .filter((leaf) => this.isMainAreaLeaf(leaf));
    const sameFile = leaves.find((leaf) => this.leafFilePath(leaf) === file.path);
    const leaf: WorkspaceLeaf = sameFile ?? leaves[0] ?? this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: FISHBONE_VIEW_TYPE,
      active: true,
      state: { file: file.path, singleDoc: file.path },
    });
    const view = leaf.view;
    if (view instanceof FishboneView) view.setData(data, file.path, file.path);
    this.detachDuplicateFishboneLeaves(file.path, leaf);
    new Notice(`已按属性生成 ${data.bones.length} 根大骨、${data.meta.sourceNoteCount} 条记录`);
  }

  /** Re-parse the source note of a single-doc fishbone, keeping manual edits. */
  async refreshSingleDoc(view: FishboneView): Promise<void> {
    const path = view.getSingleDocPath();
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice("源文档不存在");
      return;
    }
    if (isBaseFile(file)) {
      await this.openDatabaseAsFishbone(file);
      return;
    }
    await this.openNoteAsFishbone(file);
  }

  private async editLast(): Promise<void> {
    const path = this.settings.lastFilePath;
    if (!path) {
      new Notice("尚无生成记录");
      return;
    }
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice("源文件不存在");
      return;
    }
    const data = await this.loadAndUpgrade(file);
    if (!data) {
      new Notice("无法解析鱼骨图配置");
      return;
    }
    new StructureEditorModal(this.app, data, [], (confirmed) => {
      void this.finalize(confirmed, path);
    }).open();
  }

  private shouldAutoOpen(file: TFile): boolean {
    return matchesAutoOpenSuffix(file.name, this.settings.autoOpenSuffix);
  }

  private async autoOpenFishboneFile(file: TFile): Promise<void> {
    // file-open and the settled-layout scan can both request the same file.
    // Dropping the duplicate prevents two racing setViewState() calls on the
    // same leaf — the core of the Excalidraw startup conflict.
    if (this.autoOpenInFlight.has(file.path)) return;
    this.autoOpenInFlight.add(file.path);
    try {
      await this.doAutoOpenFishboneFile(file);
    } finally {
      this.autoOpenInFlight.delete(file.path);
    }
  }

  private async doAutoOpenFishboneFile(file: TFile): Promise<void> {
    // Find the leaf that opened the file (the event may fire for a background
    // open, and Excalidraw may have swapped the leaf to its own view type).
    let leaf: WorkspaceLeaf | null = null;
    this.app.workspace.iterateAllLeaves((candidate) => {
      if (leaf || !this.isMainAreaLeaf(candidate)) return;
      const view = candidate.view;
      if (view instanceof FileView && view.file?.path === file.path) {
        leaf = candidate;
        return;
      }
      if (this.leafFilePath(candidate) === file.path) leaf = candidate;
    });
    if (!leaf) {
      const active = this.app.workspace.getMostRecentLeaf();
      if (active && this.isMainAreaLeaf(active)) leaf = active;
    }
    if (!leaf) return;
    if (leaf.view instanceof FishboneView && leaf.view.getSourcePath() === file.path) {
      this.detachDuplicateFishboneLeaves(file.path, leaf);
      return;
    }
    // If Excalidraw has claimed this leaf (explicit "用 Excalidraw 打开"), do
    // not steal it back — that view-type ping-pong is what crashes restore.
    if (leaf.view?.getViewType?.() === "excalidraw") return;

    const data = await this.loadAndUpgrade(file);
    if (!data) return; // Not a valid diagram — keep the Markdown view.

    // Re-check after the async load: Excalidraw may have claimed the leaf while
    // we were reading the file. Switching now would fight its view type.
    if (leaf.view?.getViewType?.() === "excalidraw") return;

    this.rememberFishboneFile(file.path);
    await leaf.setViewState({
      type: FISHBONE_VIEW_TYPE,
      active: true,
      state: { file: file.path },
    });
    const view = leaf.view;
    if (view instanceof FishboneView && !view.getData()) {
      view.setData(data, file.path);
    }
    this.detachDuplicateFishboneLeaves(file.path, leaf);
  }

  /** The path a fishbone leaf is bound to, even while its view is deferred. */
  private leafFilePath(leaf: WorkspaceLeaf): string {
    if (leaf.view instanceof FishboneView) return leaf.view.getSourcePath();
    const state = leaf.getViewState().state as { file?: unknown } | undefined;
    return typeof state?.file === "string" ? state.file : "";
  }

  /**
   * A fishbone leaf belongs to the main document area only when neither it nor
   * any of its ancestors sits inside the left/right sidebar (desktop) or the
   * mobile drawer. Only identity checks against `workspace.leftSplit` /
   * `workspace.rightSplit` and DOM classes are used here: the
   * `WorkspaceSidedock` / `WorkspaceMobileDrawer` classes are not exposed as
   * runtime values, so `instanceof` on them throws at runtime.
   */
  private isMainAreaLeaf(leaf: WorkspaceLeaf): boolean {
    try {
      const workspace = this.app.workspace as unknown as {
        leftSplit?: unknown;
        rightSplit?: unknown;
      };
      const left = workspace.leftSplit;
      const right = workspace.rightSplit;

      const root = (leaf as unknown as { getRoot?: () => unknown }).getRoot?.();
      if (root && (root === left || root === right)) return false;

      // Walk up the workspace item chain (leaf -> tabs -> split -> sidedock).
      let parent = (leaf as unknown as { parent?: unknown }).parent;
      for (let depth = 0; parent && depth < 20; depth += 1) {
        if (parent === left || parent === right) return false;
        parent = (parent as { parent?: unknown }).parent;
      }

      // DOM fallback: deferred views and restored layouts may not expose a
      // reliable item chain, but their container is already in place.
      const el = (leaf.view as unknown as { containerEl?: HTMLElement } | null)
        ?.containerEl;
      if (
        el?.closest?.(
          ".mod-left-split, .mod-right-split, .workspace-drawer:not(.mod-root)",
        )
      ) {
        return false;
      }
      return true;
    } catch {
      // Never let sidebar detection break the workspace event loop.
      return true;
    }
  }

  /**
   * A fishbone view belongs in the main workspace only. Close anything restored
   * in the left/right sidebar so the diagram never appears twice.
   */
  private closeSidebarFishboneLeaves(): void {
    if (this.cleaningSidebar) return;
    this.cleaningSidebar = true;
    try {
      for (const leaf of this.app.workspace.getLeavesOfType(FISHBONE_VIEW_TYPE)) {
        if (!this.isMainAreaLeaf(leaf)) leaf.detach();
      }
    } finally {
      this.cleaningSidebar = false;
    }
  }

  /** Keep exactly one main-area fishbone view per document. */
  private detachDuplicateFishboneLeaves(path: string, keep: WorkspaceLeaf): void {
    for (const leaf of this.app.workspace.getLeavesOfType(FISHBONE_VIEW_TYPE)) {
      if (leaf === keep) continue;
      if (!this.isMainAreaLeaf(leaf)) {
        leaf.detach();
        continue;
      }
      if (path && this.leafFilePath(leaf) === path) leaf.detach();
    }
  }

  /**
   * Load a diagram and, when it is still a legacy Canvas-JSON file, rewrite it
   * as an Excalidraw-compatible .md so both plugins can open the same file.
   * If another plugin (typically Excalidraw) rewrote the file and stripped the
   * structure, restore it from the shadow copy kept in the plugin settings.
   */
  private async loadAndUpgrade(file: TFile): Promise<FishboneData | null> {
    const stored = await this.store.load(file);
    if (!stored) return this.restoreFromBackup(file);
    try {
      const content = await this.app.vault.read(file);
      const needsFormatUpgrade = !content.includes("excalidraw-plugin: parsed");
      // Files created before 0.2.4 lack `excalidraw-open-md`, so the Excalidraw
      // plugin would hijack the default open and show its own view instead.
      const needsDefaultViewFix =
        !needsFormatUpgrade && !content.includes("excalidraw-open-md");
      const beforeItemFormat = stored.data.meta.itemFormat;
      normalizeLayout(stored.data);
      const needsItemUpgrade = stored.data.meta.itemFormat !== beforeItemFormat;
      if (needsFormatUpgrade || needsItemUpgrade || needsDefaultViewFix) {
        await this.app.vault.modify(file, this.store.serialize(stored.data));
        new Notice(
          needsFormatUpgrade
            ? "已将旧格式图表升级为 Excalidraw 兼容文件"
            : needsDefaultViewFix
              ? "已设为默认用 Auto-Fishbone 打开（仍可用 Excalidraw 打开）"
              : "卡片已升级为「文档标题 + 链接」格式",
        );
      }
      this.rememberStructure(file.path, stored.data);
    } catch {
      // Non-fatal: the diagram still renders even if the upgrade write fails.
    }
    return stored.data;
  }

  /** Keep a compact shadow copy so an external rewrite cannot lose the diagram. */
  private rememberStructure(path: string, data: FishboneData): void {
    const meta = JSON.stringify({ request: data.meta.rules, data });
    const backups = (this.settings.structureBackups ??= {});
    const previous = backups[path];
    if (previous?.meta === meta) return;
    backups[path] = { savedAt: Date.now(), meta };
    const entries = Object.entries(backups);
    if (entries.length > 8) {
      entries
        .sort((a, b) => a[1].savedAt - b[1].savedAt)
        .slice(0, entries.length - 8)
        .forEach(([key]) => delete backups[key]);
    }
    // Dragging fires often; batch the settings write instead of hitting disk each time.
    if (this.backupTimer !== null) window.clearTimeout(this.backupTimer);
    this.backupTimer = window.setTimeout(() => {
      this.backupTimer = null;
      void this.saveSettings();
    }, 2000);
  }

  /**
   * The file no longer carries a structure (Excalidraw rewrote it) — rebuild it
   * from the shadow copy and write the diagram back so it keeps working.
   */
  private async restoreFromBackup(file: TFile): Promise<FishboneData | null> {
    const backup = this.settings.structureBackups?.[file.path];
    if (!backup) return null;
    try {
      const stored = JSON.parse(backup.meta) as { request: FishboneRequest; data: FishboneData };
      if (!stored?.data?.meta || !stored?.request) return null;
      normalizeLayout(stored.data);
      await this.store.save(stored.data, file.path);
      this.rememberStructure(file.path, stored.data);
      new Notice("检测到文件被其他插件改写，已从备份恢复鱼骨结构");
      return stored.data;
    } catch {
      return null;
    }
  }

  /** Hooks used by FishboneView to hydrate itself from persisted view state. */
  async loadFishboneFile(file: TFile): Promise<FishboneData | null> {
    return this.loadAndUpgrade(file);
  }

  /** Re-render the active diagram after a display setting changed. */
  refreshActiveView(): void {
    this.getActiveView()?.redrawPublic();
  }

  /** Move the editing toolbar to one of the four canvas edges, immediately. */
  async setEditorPanelPosition(position: EditorPanelPosition): Promise<void> {
    this.settings.editorPanelPosition = position;
    await this.saveSettings();
    this.refreshActiveView();
  }

  /** Collapse / expand the editing menu into a small dock handle. */
  async setEditorPanelHidden(hidden: boolean): Promise<void> {
    this.settings.editorPanelHidden = hidden;
    await this.saveSettings();
    this.refreshActiveView();
  }

  /** Persist the drag-reordered menu items. */
  async setEditorPanelOrder(order: string[]): Promise<void> {
    this.settings.editorPanelOrder = order;
    await this.saveSettings();
  }

  async resetEditorPanelOrder(): Promise<void> {
    this.settings.editorPanelOrder = [];
    await this.saveSettings();
    this.refreshActiveView();
  }

  rememberFishboneFile(path: string): void {
    if (this.settings.lastFilePath === path) return;
    this.settings.lastFilePath = path;
    void this.saveSettings();
  }

  /** Open the active editor file as an interactive fishbone diagram. */
  private async viewCurrentFishbone(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("请先在编辑器中打开鱼骨图文件");
      return;
    }
    await this.openFishboneFile(file);
  }

  private async openFishboneFile(file: TFile): Promise<void> {
    const data = await this.loadAndUpgrade(file);
    if (!data) {
      // "在 Auto-Fishbone 中查看" on an ordinary note used to dead-end with
      // an error. Open it as a reading-order / database fishbone instead.
      if (isBaseFile(file)) {
        await this.openDatabaseAsFishbone(file);
        return;
      }
      if (file.extension?.toLowerCase() === "md") {
        await this.openNoteAsFishbone(file);
        return;
      }
      new Notice("当前文件不是 Auto-Fishbone 图表");
      return;
    }
    this.settings.lastFilePath = file.path;
    await this.saveSettings();
    await this.openFishboneView(data, file.path);
    new Notice("已在鱼骨图视图中打开");
  }

  private getActiveView(): FishboneView | null {
    return this.app.workspace.getActiveViewOfType(FishboneView);
  }
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/");
}
