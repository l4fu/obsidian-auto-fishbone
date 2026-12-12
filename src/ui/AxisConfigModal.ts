import { App, Modal, Setting } from "obsidian";
import {
  DEFAULT_THEMES,
  uid,
  type FilterCondition,
  type FilterGroup,
  type FilterKind,
} from "../model/types";

const KINDS: Array<{ value: FilterKind; label: string }> = [
  { value: "tag", label: "标签" },
  { value: "folder", label: "文件夹" },
  { value: "path", label: "文件路径" },
  { value: "file-extension", label: "文件后缀" },
  { value: "note-property", label: "笔记属性" },
  { value: "filename-regex", label: "文件名正则" },
  { value: "text-search", label: "文本搜索" },
  { value: "bases", label: "Bases 查询" },
  { value: "manual", label: "手动勾选" },
];

export class AxisConfigModal extends Modal {
  private draft: FilterGroup;

  constructor(app: App, group: FilterGroup, private onSave: (group: FilterGroup) => void) {
    super(app);
    this.draft = JSON.parse(JSON.stringify(group)) as FilterGroup;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: `配置轴：${this.draft.name}` });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "轴内多个条件按 AND / OR 组合；轴与轴之间始终取合集。",
    });
    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "路径支持 /正则/ 或普通包含；笔记属性用 key: value（支持 /正则/ 和数组），只写 key 表示存在。",
    });

    const form = contentEl.createDiv({ cls: "ob-bone-axis-form" });

    new Setting(form).setName("轴名称").addText((text) =>
      text.setValue(this.draft.name).onChange((value) => (this.draft.name = value)),
    );

    new Setting(form).setName("配色").addDropdown((dropdown) => {
      dropdown.addOption("", "自动轮换");
      DEFAULT_THEMES.forEach((_theme, index) => {
        dropdown.addOption(String(index), `配色 ${index + 1}`);
      });
      const current = this.draft.theme
        ? String(DEFAULT_THEMES.indexOf(this.draft.theme))
        : "";
      dropdown.setValue(current).onChange((value) => {
        this.draft.theme = value === "" ? null : DEFAULT_THEMES[Number(value)];
      });
    });

    new Setting(form).setName("条件组合").addDropdown((dropdown) =>
      dropdown
        .addOption("or", "OR — 任一满足")
        .addOption("and", "AND — 全部满足")
        .setValue(this.draft.logic)
        .onChange((value) => (this.draft.logic = value as "and" | "or")),
    );

    new Setting(form).setName("上下方位").addDropdown((dropdown) =>
      dropdown
        .addOption("auto", "自动交替")
        .addOption("up", "上方")
        .addOption("down", "下方")
        .setValue(this.draft.side)
        .onChange((value) => (this.draft.side = value as "up" | "down" | "auto")),
    );

    form.createEl("h3", { text: "筛选条件" });
    const list = form.createDiv({ cls: "ob-bone-axis-list" });
    const renderConditions = () => {
      list.empty();
      this.draft.conditions.forEach((condition, index) => {
        const row = list.createDiv({ cls: "ob-bone-condition-row" });
        const select = row.createEl("select");
        for (const kind of KINDS) {
          const option = select.createEl("option", { value: kind.value, text: kind.label });
          if (kind.value === condition.kind) option.selected = true;
        }
        select.onchange = () => (condition.kind = select.value as FilterKind);

        const input = row.createEl("input", { type: "text" });
        input.value = condition.expression;
        input.placeholder = this.placeholderFor(condition.kind);
        input.oninput = () => (condition.expression = input.value);

        const remove = row.createEl("button", { text: "×", title: "删除条件" });
        remove.onclick = () => {
          this.draft.conditions.splice(index, 1);
          renderConditions();
        };
      });
      if (this.draft.conditions.length === 0) {
        list.createEl("p", { cls: "ob-bone-hint", text: "尚未添加条件。" });
      }
    };
    renderConditions();

    const addButton = form.createEl("button", { text: "+ 添加条件" });
    addButton.onclick = () => {
      const condition: FilterCondition = { id: uid("cond"), kind: "tag", expression: "" };
      this.draft.conditions.push(condition);
      renderConditions();
    };

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    const save = footer.createEl("button", { text: "保存" });
    save.onclick = () => {
      this.onSave(this.draft);
      this.close();
    };
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private placeholderFor(kind: FilterKind): string {
    switch (kind) {
      case "folder":
        return "notes/project/";
      case "path":
        return "/^projects\\/.*\\.md$/ 或 projects/";
      case "file-extension":
        return "md, canvas";
      case "note-property":
        return "status: done 或 /^20\\d{2}$/";
      case "tag":
        return "#项目/演进";
      case "filename-regex":
        return "^20\\d{2}-.*";
      case "text-search":
        return "关键词";
      case "bases":
        return "notes.base";
      case "manual":
        return '["path/to/note.md"]';
      default:
        return "";
    }
  }
}
