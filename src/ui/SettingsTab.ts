import { App, Modal, Notice, PluginSettingTab, Setting } from "obsidian";
import type ObBonePlugin from "../main";
import type {
  CanvasBackground,
  EditorPanelPosition,
  IconShape,
  IconSpec,
  LibraryItemSpec,
} from "../model/types";
import { DEFAULT_ICONS, resolveIconSpecs } from "../storage/IconLibrary";
import { parseExcalidrawLibrary, serializeLibrary } from "../storage/ExcalidrawLib";

export class SettingsTab extends PluginSettingTab {
  constructor(app: App, private plugin: ObBonePlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    const settings = this.plugin.settings;
    const save = (): void => {
      void this.plugin.saveSettings();
    };

    new Setting(containerEl)
      .setName("存储文件夹")
      .setDesc("鱼骨图文件保存的 vault 内目录；留空表示 vault 根目录。")
      .addText((text) =>
        text
          .setPlaceholder("Auto-Fishbone")
          .setValue(settings.storageFolder)
          .onChange((value) => {
            settings.storageFolder = value.trim();
            save();
          }),
      );

    new Setting(containerEl)
      .setName("文件名模板")
      .setDesc(
        "新文件名（固定 .md 后缀）。支持 {{topic}} 占位符；默认 fishidone 生成 fishidone.md。",
      )
      .addText((text) =>
        text
          .setPlaceholder("fishidone")
          .setValue(settings.fileNameTemplate)
          .onChange((value) => {
            settings.fileNameTemplate = value.trim();
            save();
          }),
      );

    new Setting(containerEl)
      .setName("自动打开的文件名后缀")
      .setDesc(
        "文件名以此后缀结尾时，双击默认用 Auto-Fishbone 鱼骨图视图打开（留空关闭）。默认 fishidone.md。",
      )
      .addText((text) =>
        text
          .setPlaceholder("fishidone.md")
          .setValue(settings.autoOpenSuffix)
          .onChange((value) => {
            settings.autoOpenSuffix = value.trim();
            save();
          }),
      );

    new Setting(containerEl)
      .setName("时间字段")
      .setDesc("frontmatter 时间字段，逗号分隔；缺失时回退文件创建时间。")
      .addText((text) =>
        text
          .setPlaceholder("date, created")
          .setValue(settings.timeFields.join(", "))
          .onChange((value) => {
            settings.timeFields = value
              .split(/[,，]/)
              .map((part) => part.trim())
              .filter(Boolean);
            save();
          }),
      );

    new Setting(containerEl)
      .setName("时间粒度")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("year", "年")
          .addOption("month", "月")
          .addOption("day", "日")
          .setValue(settings.timeFormat)
          .onChange((value) => {
            settings.timeFormat = value as typeof settings.timeFormat;
            save();
          }),
      );

    new Setting(containerEl)
      .setName("大骨标题模板")
      .addText((text) =>
        text.setValue(settings.titleTemplate).onChange((value) => {
          settings.titleTemplate = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("子刺要点字段")
      .setDesc("填 frontmatter 字段名则取值，否则作为固定文本。")
      .addText((text) =>
        text.setValue(settings.labelSource).onChange((value) => {
          settings.labelSource = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("子刺正文模板")
      .addText((text) =>
        text.setValue(settings.textTemplate).onChange((value) => {
          settings.textTemplate = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("标签字段")
      .addText((text) =>
        text.setValue(settings.tagField).onChange((value) => {
          settings.tagField = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("摘要长度")
      .addSlider((slider) =>
        slider
          .setLimits(0, 300, 10)
          .setValue(settings.excerptLength)
          .setDynamicTooltip()
          .onChange((value) => {
            settings.excerptLength = value;
            save();
          }),
      );

    new Setting(containerEl)
      .setName("摘要来源")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("first-paragraph", "正文首段")
          .addOption("field", "指定字段")
          .addOption("none", "不填")
          .setValue(settings.excerptMode)
          .onChange((value) => {
            settings.excerptMode = value as typeof settings.excerptMode;
            save();
          }),
      );

    new Setting(containerEl)
      .setName("生成双链连线")
      .setDesc("收集笔记之间的双向链接关系（数据结构中保留，供后续分析使用）。")
      .addToggle((toggle) =>
        toggle.setValue(settings.linkLines).onChange((value) => {
          settings.linkLines = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("绘制卡片间双链曲线")
      .setDesc(
        "默认关闭以保持鱼骨图清晰。开启后仅连接同一子轴内的双链笔记，跨子轴的连线不会绘制。",
      )
      .addToggle((toggle) =>
        toggle.setValue(settings.showLinkLines).onChange((value) => {
          settings.showLinkLines = value;
          save();
          this.plugin.refreshActiveView();
        }),
      );

    new Setting(containerEl)
      .setName("默认造型")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("expand", "推演型（鱼头在左）")
          .addOption("converge", "汇聚型（鱼头在右）")
          .setValue(settings.shape)
          .onChange((value) => {
            settings.shape = value as typeof settings.shape;
            save();
          }),
      );

    new Setting(containerEl)
      .setName("主轴长度")
      .setDesc(
        "主轴末端会随大骨自动计算长度。拖动大刺后如残留一段过长的主轴，可用工具栏「截短主轴」命令收回；" +
          "也可以直接拖动画布上主轴末端的橙色圆点自定义长度，「恢复主轴」回到自动长度。旧版的整体缩放滑块已移除。",
      );

    new Setting(containerEl)
      .setName("双击卡片打开笔记")
      .setDesc("开启后双击卡片会在 Obsidian 中打开它对应的文档；单击卡片则进入内容编辑（单击卡片内的链接仍可立即打开）。")
      .addToggle((toggle) =>
        toggle.setValue(settings.nodeJump).onChange((value) => {
          settings.nodeJump = value;
          save();
        }),
      );

    new Setting(containerEl)
      .setName("编辑菜单位置")
      .setDesc(
        "编辑工具栏（绘图工具、撤销、素材库、生成、导出等按钮）显示在画布的上 / 下 / 左 / 右。" +
          "上、下为横排；左、右为竖排且可滚动。属性检查器会自动浮在对侧，避免重叠。",
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("top", "上方（默认）")
          .addOption("bottom", "下方")
          .addOption("left", "左侧")
          .addOption("right", "右侧")
          .setValue(settings.editorPanelPosition ?? "top")
          .onChange((value) => {
            settings.editorPanelPosition = value as EditorPanelPosition;
            void save();
            this.plugin.refreshActiveView();
          }),
      );

    new Setting(containerEl)
      .setName("靠边隐藏编辑菜单")
      .setDesc("开启后只保留边缘的小把手；点击把手或执行命令即可展开。菜单项按空间自动换行，可直接拖拽排序。")
      .addToggle((toggle) =>
        toggle.setValue(settings.editorPanelHidden ?? false).onChange((value) => {
          settings.editorPanelHidden = value;
          void save();
          this.plugin.refreshActiveView();
        }),
      );

    new Setting(containerEl)
      .setName("恢复菜单默认排序")
      .setDesc("清除通过拖拽保存的菜单项顺序。")
      .addButton((button) =>
        button.setButtonText("恢复默认顺序").onClick(() => void this.plugin.resetEditorPanelOrder()),
      );

    this.renderDrawingDefaults(containerEl);
    this.renderBackgroundDefaults(containerEl);
    this.renderSingleDocSettings(containerEl);
    this.renderLibrarySettings(containerEl);
    this.renderIconSettings(containerEl);
  }

  /** Global fallback canvas background; a document can override it. */
  private renderBackgroundDefaults(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const save = (): void => {
      void this.plugin.saveSettings();
    };
    const refresh = () => this.plugin.refreshActiveView();
    const bg = () => (settings.defaultBackground ??= {});

    new Setting(containerEl).setName("画布背景").setHeading();
    new Setting(containerEl)
      .setName("背景颜色")
      .setDesc("留空则跟随 Obsidian 主题，不设置任何默认背景。")
      .addText((text) =>
        text
          .setPlaceholder("留空 = 跟随主题")
          .setValue(bg().color ?? "")
          .onChange((value) => {
            bg().color = value.trim() || undefined;
            save();
            refresh();
          }),
      );
    new Setting(containerEl)
      .setName("背景图片")
      .setDesc("库内图片路径、data URI 或 http(s) 链接；留空表示不使用图片。")
      .addText((text) =>
        text
          .setPlaceholder("Auto-Fishbone/bg.png")
          .setValue(bg().image ?? "")
          .onChange((value) => {
            bg().image = value.trim() || undefined;
            save();
            refresh();
          }),
      );
    new Setting(containerEl)
      .setName("图片填充方式")
      .addDropdown((dropdown) =>
        dropdown
          .addOptions({
            cover: "铺满 (cover)",
            contain: "适应 (contain)",
            stretch: "拉伸 (stretch)",
            tile: "平铺 (tile)",
          })
          .setValue(bg().mode ?? "cover")
          .onChange((value) => {
            bg().mode = value as CanvasBackground["mode"];
            save();
            refresh();
          }),
      );
    new Setting(containerEl)
      .setName("点阵网格")
      .setDesc("在背景上叠加浅色点阵（默认关闭）。")
      .addToggle((toggle) =>
        toggle.setValue(bg().grid ?? false).onChange((value) => {
          bg().grid = value;
          save();
          refresh();
        }),
      );
  }

  /** Parsing limits for opening a single note as a fishbone by reading order. */
  private renderSingleDocSettings(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const save = (): void => {
      void this.plugin.saveSettings();
    };
    new Setting(containerEl).setName("单篇文档鱼骨图").setHeading();
    new Setting(containerEl)
      .setName("最多章节数")
      .setDesc("按行文顺序渲染时作为大骨的最多标题数。")
      .addSlider((slider) => {
        slider.setLimits(3, 30, 1);
        slider.setValue(settings.singleDocMaxSections ?? 12);
        slider.setDynamicTooltip();
        slider.onChange((value) => {
          settings.singleDocMaxSections = value;
          save();
        });
      });
    new Setting(containerEl)
      .setName("每节最多内容块")
      .setDesc("每个章节最多生成的卡片数（段落 / 列表 / 引用 / 代码块）。")
      .addSlider((slider) => {
        slider.setLimits(3, 60, 1);
        slider.setValue(settings.singleDocMaxBlocks ?? 20);
        slider.setDynamicTooltip();
        slider.onChange((value) => {
          settings.singleDocMaxBlocks = value;
          save();
        });
      });
    new Setting(containerEl)
      .setName("卡片摘要字数")
      .setDesc("每张卡片正文最多显示的字符数。")
      .addSlider((slider) => {
        slider.setLimits(20, 200, 10);
        slider.setValue(settings.singleDocMaxChars ?? 60);
        slider.setDynamicTooltip();
        slider.onChange((value) => {
          settings.singleDocMaxChars = value;
          save();
        });
      });
  }

  /** Defaults used when a new shape / line / text is drawn on the canvas. */
  private renderDrawingDefaults(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const save = (): void => {
      void this.plugin.saveSettings();
    };
    new Setting(containerEl).setName("绘图默认样式").setHeading();
    new Setting(containerEl)
      .setName("默认描边颜色")
      .setDesc("十六进制颜色，例如 #1e1e1e。绘制后可在右侧检查器逐项修改。")
      .addText((text) =>
        text
          .setPlaceholder("#1e1e1e")
          .setValue(settings.defaultStrokeColor ?? "#1e1e1e")
          .onChange((value) => {
            settings.defaultStrokeColor = value.trim() || "#1e1e1e";
            save();
          }),
      );
    new Setting(containerEl)
      .setName("默认填充颜色")
      .setDesc("填 transparent 表示不填充。")
      .addText((text) =>
        text
          .setPlaceholder("transparent")
          .setValue(settings.defaultFillColor ?? "transparent")
          .onChange((value) => {
            settings.defaultFillColor = value.trim() || "transparent";
            save();
          }),
      );
    new Setting(containerEl)
      .setName("默认线宽")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("1", "1 px")
          .addOption("2", "2 px")
          .addOption("4", "4 px")
          .addOption("8", "8 px")
          .setValue(String(settings.defaultStrokeWidth ?? 2))
          .onChange((value) => {
            settings.defaultStrokeWidth = Number(value);
            save();
          }),
      );
  }

  /** Imported .excalidrawlib files become insertable canvas assets. */
  private renderLibrarySettings(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const libraries = (settings.libraries ??= {});
    const save = (): void => {
      void this.plugin.saveSettings();
    };

    new Setting(containerEl).setName("Excalidraw 素材库（.excalidrawlib）").setHeading();
    containerEl.createEl("p", {
      cls: "ob-bone-hint",
      text:
        "导入标准 .excalidrawlib 后，可在鱼骨图工具栏「素材库」里把每个素材作为一组可编辑图元插入画布：" +
        "整体拖动、改色、改线型、复制、导出为库都支持。也支持旧版库数组或单个 {name, elements} JSON。",
    });

    for (const [name, items] of Object.entries(libraries)) {
      const list = items ?? [];
      new Setting(containerEl)
        .setName(name)
        .setDesc(`${list.length} 个素材`)
        .addButton((button) =>
          button
            .setButtonText("导出")
            .setTooltip("另存为 .excalidrawlib")
            .onClick(() =>
              void this.plugin.exportLibraryFile(
                `${name.replace(/[\\/:*?"<>|]/g, "_")}.excalidrawlib`,
                serializeLibrary(list, name),
              ),
            ),
        )
        .addButton((button) =>
          button
            .setButtonText("删除")
            .onClick(() => {
              delete libraries[name];
              void save();
              this.display();
            }),
        );
    }

    new Setting(containerEl)
      .setName("导入 / 导出")
      .setDesc("可选择本地 .excalidrawlib / .json 文件，或直接粘贴库内容。")
      .addButton((button) =>
        button
          .setButtonText("导入 .excalidrawlib")
          .setCta()
          .onClick(() => {
            new LibraryImportModal(this.app, (name, items) => {
              libraries[name] = items;
              void save();
              this.display();
              new Notice(`已导入素材库「${name}」：${items.length} 个素材`);
            }).open();
          }),
      )
      .addButton((button) =>
        button
          .setButtonText("导出全部素材")
          .onClick(() => {
            const all = Object.entries(libraries).flatMap(([, items]) => items ?? []);
            if (!all.length) {
              new Notice("还没有导入任何素材");
              return;
            }
            void this.plugin.exportLibraryFile("auto-fishbone-assets.excalidrawlib", serializeLibrary(all));
          }),
      );

    const total = Object.values(libraries).reduce((sum, items) => sum + (items?.length ?? 0), 0);
    containerEl.createEl("p", {
      cls: "ob-bone-hint",
      text: `当前已导入 ${Object.keys(libraries).length} 个素材库，共 ${total} 个素材。`,
    });
  }

  /** Per-icon editing / re-import of the built-in icon library. */
  private renderIconSettings(containerEl: HTMLElement): void {
    const settings = this.plugin.settings;
    const overrides = (settings.iconOverrides ??= {});
    const save = (): void => {
      void this.plugin.saveSettings();
    };

    new Setting(containerEl).setName("内置图标库").setHeading();
    containerEl.createEl("p", {
      cls: "ob-bone-hint",
      text:
        "每一个内置图标都可以单独改名、改形状或重新灌入。保存后，画布插入、图标选择器和导出的 " +
        ".excalidrawlib 会同时生效。坐标单位为像素，原点在图标自身左上角。",
    });

    for (const base of DEFAULT_ICONS) {
      const override = overrides[base.name];
      const active = override ?? base;
      const detail = override
        ? `${active.elements.length} 个图元${active.name !== base.name ? ` · 显示为「${active.name}」` : ""}`
        : `${active.elements.length} 个图元 · 默认`;
      new Setting(containerEl)
        .setName(base.name)
        .setDesc(detail)
        .addButton((button) =>
          button
            .setButtonText("编辑")
            .setTooltip("修改名称与形状 JSON")
            .onClick(() => {
              new IconEditorModal(this.app, active, (spec) => {
                overrides[base.name] = spec;
                void save();
                this.display();
                this.plugin.refreshActiveView();
              }).open();
            }),
        )
        .addButton((button) =>
          button
            .setButtonText("恢复默认")
            .setDisabled(!override)
            .onClick(() => {
              delete overrides[base.name];
              void save();
              this.display();
              this.plugin.refreshActiveView();
            }),
        );
    }

    new Setting(containerEl)
      .setName("导入 / 导出")
      .setDesc("支持粘贴图标 JSON、完整图标库，或选择 .excalidrawlib 文件；同名图标会替换当前定义。")
      .addButton((button) =>
        button
          .setButtonText("导入图标")
          .setCta()
          .onClick(() => {
            new IconImportModal(this.app, (specs) => {
              for (const spec of specs) overrides[spec.name] = spec;
              void save();
              this.display();
              new Notice(`已导入 ${specs.length} 个图标`);
            }).open();
          }),
      )
      .addButton((button) =>
        button
          .setButtonText("导出图标库")
          .onClick(() => void this.plugin.exportIconLibrary()),
      );

    const summary = resolveIconSpecs(overrides);
    containerEl.createEl("p", {
      cls: "ob-bone-hint",
      text: `当前可用图标：${summary.length} 个（${summary.map((spec) => spec.name).join(" / ")}）`,
    });
  }
}

class IconEditorModal extends Modal {
  constructor(app: App, private spec: IconSpec, private onSave: (spec: IconSpec) => void) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: `编辑图标：${this.spec.name}` });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text:
        '形状 JSON 是一个数组，每个图元形如 {"type":"rectangle|ellipse|diamond|line|arrow|text","x":0,"y":0,"w":60,"h":40,' +
        '"text":"文字","color":"#1e1e1e","fill":"#a5d8ff","points":[[0,0],[40,0]]}。',
    });

    const nameField = contentEl.createEl("input", { type: "text" });
    nameField.value = this.spec.name;
    nameField.placeholder = "图标名称";
    nameField.addClass("ob-bone-icon-name");

    const area = contentEl.createEl("textarea", { cls: "ob-bone-icon-json" });
    area.value = JSON.stringify(this.spec.elements, null, 2);
    area.spellcheck = false;

    const error = contentEl.createDiv({ cls: "ob-bone-warning" });
    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const save = footer.createEl("button", { text: "保存", cls: "mod-cta" });
    const cancel = footer.createEl("button", { text: "取消" });

    save.onclick = () => {
      const name = nameField.value.trim();
      if (!name) {
        error.textContent = "名称不能为空。";
        return;
      }
      try {
        const parsed = JSON.parse(area.value) as IconShape[];
        if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("形状数组不能为空");
        const elements = parsed.map((element) => this.normalize(element));
        this.onSave({ name, elements });
        this.close();
      } catch (cause) {
        error.textContent = `JSON 无法解析：${String(cause)}`;
      }
    };
    cancel.onclick = () => this.close();
  }

  private normalize(element: IconShape): IconShape {
    const type = element?.type;
    if (!["rectangle", "ellipse", "diamond", "line", "arrow", "text"].includes(type)) {
      throw new Error(`不支持的图元类型：${String(type)}`);
    }
    const num = (value: unknown, fallback = 0) =>
      typeof value === "number" && Number.isFinite(value) ? value : fallback;
    return {
      type,
      x: num(element.x),
      y: num(element.y),
      w: num(element.w, 40),
      h: num(element.h, 24),
      text: typeof element.text === "string" ? element.text : undefined,
      color: typeof element.color === "string" ? element.color : undefined,
      fill: typeof element.fill === "string" ? element.fill : undefined,
      points: Array.isArray(element.points)
        ? element.points.map((point) => [num(point?.[0]), num(point?.[1])] as number[])
        : undefined,
      strokeWidth: typeof element.strokeWidth === "number" ? element.strokeWidth : undefined,
      strokeStyle:
        element.strokeStyle === "solid" || element.strokeStyle === "dashed" || element.strokeStyle === "dotted"
          ? element.strokeStyle
          : undefined,
      opacity: typeof element.opacity === "number" ? element.opacity : undefined,
      fontSize: typeof element.fontSize === "number" ? element.fontSize : undefined,
    };
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

class IconImportModal extends Modal {
  constructor(app: App, private onImport: (specs: IconSpec[]) => void) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "导入图标" });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text:
        "粘贴单个图标（{name, elements}）、图标数组，或 Excalidraw 图标库（.excalidrawlib）内容，也可以直接选择文件。",
    });

    const fileInput = contentEl.createEl("input", { type: "file" });
    fileInput.accept = ".json,.excalidrawlib,application/json";
    const area = contentEl.createEl("textarea", { cls: "ob-bone-icon-json" });
    area.placeholder = '{ "name": "我的图标", "elements": [ … ] }';
    area.spellcheck = false;
    const error = contentEl.createDiv({ cls: "ob-bone-warning" });

    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      area.value = await file.text();
    };

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const run = footer.createEl("button", { text: "导入", cls: "mod-cta" });
    const cancel = footer.createEl("button", { text: "取消" });
    run.onclick = () => {
      try {
        const specs = this.parse(area.value);
        if (!specs.length) throw new Error("没有找到可用图标");
        this.onImport(specs);
        this.close();
      } catch (cause) {
        error.textContent = `无法导入：${String(cause)}`;
      }
    };
    cancel.onclick = () => this.close();
  }

  private parse(text: string): IconSpec[] {
    // The shared library parser understands .excalidrawlib v2, legacy arrays,
    // single items and full scenes, and keeps stroke / fill / dash / opacity.
    return parseExcalidrawLibrary(text).items;
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** Import a whole .excalidrawlib as an insertable canvas asset library. */
class LibraryImportModal extends Modal {
  constructor(
    app: App,
    private onImport: (name: string, items: LibraryItemSpec[]) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "导入 .excalidrawlib 素材库" });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text:
        "选择 Excalidraw 导出的库文件，或粘贴库内容。支持矩形 / 椭圆 / 菱形 / 线 / 箭头 / 文字；" +
        "图片、自由画笔与 frame 会被跳过。导入后可在画布工具栏「素材库」中插入。",
    });

    const fileInput = contentEl.createEl("input", { type: "file" });
    fileInput.accept = ".excalidrawlib,.json,application/json";
    const nameField = contentEl.createEl("input", { type: "text", cls: "ob-bone-icon-name" });
    nameField.placeholder = "库名称（留空则用文件名）";
    const area = contentEl.createEl("textarea", { cls: "ob-bone-icon-json" });
    area.placeholder = '{ "type": "excalidrawlib", "libraryItems": [ … ] }';
    area.spellcheck = false;
    const error = contentEl.createDiv({ cls: "ob-bone-warning" });

    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      area.value = await file.text();
      if (!nameField.value) nameField.value = file.name.replace(/\.(excalidrawlib|json)$/i, "");
    };

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const run = footer.createEl("button", { text: "导入", cls: "mod-cta" });
    const cancel = footer.createEl("button", { text: "取消" });
    run.onclick = () => {
      try {
        const name = nameField.value.trim() || "导入素材库";
        const parsed = parseExcalidrawLibrary(area.value, name);
        this.onImport(name, parsed.items);
        this.close();
      } catch (cause) {
        error.textContent = `无法导入：${String(cause)}`;
      }
    };
    cancel.onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
