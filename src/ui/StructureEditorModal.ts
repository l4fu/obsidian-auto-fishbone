import { App, Modal, Notice, TFile } from "obsidian";
import type { FishboneData } from "../model/types";

/** Review and edit generated structure before it becomes a diagram. */
export class StructureEditorModal extends Modal {
  private draft: FishboneData;
  private mode: "table" | "json" = "table";

  constructor(
    app: App,
    data: FishboneData,
    private warnings: string[],
    private onConfirm: (data: FishboneData) => void,
  ) {
    super(app);
    this.draft = JSON.parse(JSON.stringify(data)) as FishboneData;
  }

  onOpen(): void {
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "结构编辑与确认" });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: `共 ${this.draft.timeline.length} 个时间节点、${this.draft.bones.length} 根大骨、${this.draft.meta.sourceNoteCount} 条来源笔记。确认后才渲染。`,
    });

    if (this.warnings.length > 0) {
      const warning = contentEl.createDiv({ cls: "ob-bone-warning" });
      warning.textContent = `发现 ${this.warnings.length} 个校验提示：\n${this.warnings.slice(0, 8).join("\n")}`;
    }

    const tabs = contentEl.createDiv({ cls: "ob-bone-toolbar" });
    const tableButton = tabs.createEl("button", { text: "表格视图" });
    tableButton.onclick = () => {
      this.mode = "table";
      this.render();
    };
    const jsonButton = tabs.createEl("button", { text: "JSON 视图" });
    jsonButton.onclick = () => {
      this.mode = "json";
      this.render();
    };

    if (this.mode === "table") this.renderTable(contentEl);
    else this.renderJson(contentEl);

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const confirm = footer.createEl("button", { text: "确认成图" });
    confirm.onclick = () => this.confirm();
    const cancel = footer.createEl("button", { text: "放弃" });
    cancel.onclick = () => this.close();
  }

  private renderTable(container: HTMLElement): void {
    const table = container.createEl("table", { cls: "ob-bone-editor-table" });
    const header = table.createEl("thead").createEl("tr");
    for (const label of ["轴", "时间", "文档标题", "章节标题", "文档链接", ""]) {
      header.createEl("th", { text: label });
    }
    const body = table.createEl("tbody");
    for (const bone of this.draft.bones) {
      for (const item of bone.items) {
        const row = body.createEl("tr");
        row.createEl("td", { text: bone.axisName });
        row.createEl("td", { text: item.time ?? "" });

        const titleInput = row.createEl("td").createEl("input", { type: "text" });
        titleInput.value = item.label;
        titleInput.oninput = () => (item.label = titleInput.value);

        const sectionInput = row.createEl("td").createEl("input", { type: "text" });
        sectionInput.value = item.text;
        sectionInput.placeholder = "（可选）";
        sectionInput.oninput = () => (item.text = sectionInput.value);

        const linkCell = row.createEl("td");
        const link = linkCell.createEl("a", {
          cls: "internal-link",
          text: item.sourceNoteId,
          href: item.sourceNoteId,
        });
        link.setAttribute("data-href", item.sourceNoteId);
        link.onclick = (event) => {
          event.preventDefault();
          const file = this.app.vault.getAbstractFileByPath(item.sourceNoteId);
          if (file instanceof TFile) {
            void this.app.workspace.getLeaf("tab").openFile(file);
          } else {
            void this.app.workspace.openLinkText(item.sourceNoteId, "", true);
          }
        };

        const remove = row.createEl("td").createEl("button", { text: "×" });
        remove.onclick = () => {
          bone.items = bone.items.filter((candidate) => candidate.id !== item.id);
          this.render();
        };
      }
    }
    if (this.draft.bones.length === 0) {
      container.createEl("p", {
        cls: "ob-bone-hint",
        text: "当前没有大骨。请检查子轴筛选条件是否命中了笔记。",
      });
    }
  }

  private renderJson(container: HTMLElement): void {
    const textarea = container.createEl("textarea");
    textarea.rows = 18;
    textarea.setCssProps({ width: "100%" });
    textarea.value = JSON.stringify(this.draft, null, 2);
    const error = container.createDiv({ cls: "ob-bone-warning" });
    textarea.oninput = () => {
      try {
        this.draft = JSON.parse(textarea.value) as FishboneData;
        error.textContent = "";
      } catch (exception) {
        error.textContent = `JSON 解析失败：${String(exception)}`;
      }
    };
  }

  private confirm(): void {
    const textarea = this.contentEl.querySelector("textarea");
    if (textarea && this.mode === "json") {
      try {
        this.draft = JSON.parse(textarea.value) as FishboneData;
      } catch {
        new Notice("JSON 无效，请修正后再确认");
        return;
      }
    }
    this.onConfirm(this.draft);
    this.close();
  }
}
