import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { isBaseFile } from "../core/BaseQuery";
import { DatabaseFishbone } from "../core/DatabaseFishbone";
import type { FishboneData, PluginSettings } from "../model/types";

/** Pick which database column splits the big bones, then open it as a fishbone. */
export class DatabaseFishboneModal extends Modal {
  private groupProperty = "";
  private titleProperty = "";
  private timeProperty = "date";
  private columns: string[] = [];
  private sources: TFile[] = [];

  constructor(
    app: App,
    private file: TFile,
    private content: string,
    private settings: PluginSettings,
    private onSubmit: (data: FishboneData) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    void this.init();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async init(): Promise<void> {
    const db = new DatabaseFishbone(this.app);
    this.columns = await db.columns(this.file, this.content);
    // A note with no Markdown table (e.g. one that merely embeds a Bases
    // view) has no columns of its own. Offer the vault's real data sources.
    if (this.columns.length === 0) {
      this.sources = this.app.vault.getFiles().filter((file) => isBaseFile(file)).slice(0, 60);
    } else {
      this.sources = [];
    }
    this.groupProperty =
      this.columns.find((column) =>
        /^(group|category|type|status|分类|分组|类型|状态)$/i.test(column),
      ) ??
      this.columns.find((column) => /^(tags|file\.tags|名称|name|basename)$/i.test(column)) ??
      this.columns.find((column) => !/(ctime|mtime|date|time|日期|时间)/i.test(column)) ??
      this.columns[0] ??
      "";
    this.titleProperty =
      this.columns.find((column) => /^(title|name|file|标题|名称)$/i.test(column)) ??
      this.columns[0] ??
      "";
    this.timeProperty =
      this.columns.find((column) => /^(date|created|time|日期|时间)$/i.test(column)) ?? "date";
    this.render();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: `按属性打开鱼骨图：${this.file.basename}` });
    if (this.columns.length === 0) {
      contentEl.createEl("p", {
        cls: "ob-bone-hint",
        text:
          this.sources.length > 0
            ? "当前文件没有可识别的列（它可能是嵌入了数据库视图的笔记）。请选择一个 .base 数据源："
            : "没有找到可用列：请打开 .base 文件（会读取其筛选出的笔记属性），或包含表头的 Markdown 表格。",
      });
      if (this.sources.length > 0) {
        new Setting(contentEl).setName("数据源").addDropdown((select) => {
          select.addOption("", "（请选择）");
          for (const source of this.sources) select.addOption(source.path, source.path);
          select.onChange(async (path) => {
            const source = this.sources.find((entry) => entry.path === path);
            if (!source) return;
            this.file = source;
            this.content = await this.app.vault.read(source);
            await this.init();
          });
        });
      }
      const cancel = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" }).createEl("button", {
        text: "取消",
      });
      cancel.onclick = () => this.close();
      return;
    }

    const dropdown = (
      name: string,
      value: string,
      setValue: (next: string) => void,
      allowEmpty = false,
    ) =>
      new Setting(contentEl).setName(name).addDropdown((select) => {
        if (allowEmpty) select.addOption("", "（不指定）");
        for (const column of this.columns) select.addOption(column, column);
        select.setValue(value).onChange((next) => setValue(next));
      });

    dropdown("按哪一列 / 属性分大刺", this.groupProperty, (value) => (this.groupProperty = value));
    dropdown("卡片标题列", this.titleProperty, (value) => (this.titleProperty = value), true);
    dropdown("时间列（绝对顺序）", this.timeProperty, (value) => (this.timeProperty = value), true);

    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "同一属性的每个取值生成一根大刺；时间早的排左侧、晚的排右侧。编辑保存在插件数据中，不会改写源数据库。",
    });

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const open = footer.createEl("button", { text: "打开为鱼骨图" });
    open.onclick = () => void this.generate();
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
  }

  private async generate(): Promise<void> {
    try {
      const data = await new DatabaseFishbone(this.app).parse(
        this.file,
        this.content,
        {
          groupProperty: this.groupProperty,
          titleProperty: this.titleProperty,
          timeProperty: this.timeProperty,
        },
        this.settings,
      );
      this.onSubmit(data);
      this.close();
    } catch (error) {
      new Notice(error instanceof Error ? error.message : "读取数据库失败");
    }
  }
}
