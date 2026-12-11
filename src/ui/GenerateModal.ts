import { App, Modal, Setting } from "obsidian";
import {
  createDefaultGroup,
  type FishboneRequest,
  type FilterGroup,
  type PluginSettings,
} from "../model/types";
import { AxisConfigModal } from "./AxisConfigModal";

/** Main configuration panel: topic, main axis, sub-axes and generation. */
export class GenerateModal extends Modal {
  private request: FishboneRequest;

  constructor(
    app: App,
    settings: PluginSettings,
    private onGenerate: (request: FishboneRequest) => void,
    initial?: FishboneRequest,
    private onBlank?: (topic: string) => void,
  ) {
    super(app);
    this.request = initial
      ? JSON.parse(JSON.stringify(initial)) as FishboneRequest
      : {
          topic: "",
          mainAxis: {
            ...createDefaultGroup("主轴", 0),
            conditions: [],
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

  onOpen(): void {
    const { contentEl } = this;
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "新建鱼骨图" });

    new Setting(contentEl).setName("主题词").addText((text) =>
      text
        .setPlaceholder("技术演进史")
        .setValue(this.request.topic)
        .onChange((value) => (this.request.topic = value)),
    );

    contentEl.createEl("h3", { text: "主轴" });
    this.renderAxisChip(contentEl, this.request.mainAxis, "主轴", (group) => {
      this.request.mainAxis = group;
    });

    contentEl.createEl("h3", { text: "子轴" });
    const list = contentEl.createDiv({ cls: "ob-bone-axis-list" });
    this.request.subAxes.forEach((axis, index) => {
      this.renderAxisChip(list, axis, `子轴 ${index + 1}`, (group) => {
        this.request.subAxes[index] = group;
      }, () => {
        this.request.subAxes.splice(index, 1);
        this.render();
      });
    });

    const addAxis = contentEl.createEl("button", { text: "+ 新增子轴" });
    addAxis.onclick = () => {
      this.request.subAxes.push(
        createDefaultGroup(`子轴 ${this.request.subAxes.length + 1}`, this.request.subAxes.length),
      );
      this.render();
    };

    contentEl.createEl("p", {
      cls: "ob-bone-hint",
      text: "每个轴可配置多个条件并按 AND / OR 组合；轴与轴之间取合集。条件摘要会显示在骨端最外侧。也可以先创建空白文档，之后再补充条件。",
    });

    const footer = contentEl.createDiv({ cls: "ob-bone-dialog-button-container" });
    if (this.onBlank) {
      const blank = footer.createEl("button", { text: "创建空白文档" });
      blank.onclick = () => {
        this.onBlank?.(this.request.topic.trim() || "未命名鱼骨图");
        this.close();
      };
    }
    const generate = footer.createEl("button", { text: "生成结构" });
    generate.onclick = () => {
      if (!this.request.topic.trim()) {
        this.request.topic = "未命名鱼骨图";
      }
      this.onGenerate(this.request);
      this.close();
    };
    const cancel = footer.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
  }

  private renderAxisChip(
    parent: HTMLElement,
    group: FilterGroup,
    label: string,
    onSave: (group: FilterGroup) => void,
    onDelete?: () => void,
  ): void {
    const chip = parent.createDiv({ cls: "ob-bone-axis-chip" });
    const dot = chip.createSpan({ cls: "dot" });
    dot.style.background = group.theme?.border ?? "var(--interactive-accent)";
    chip.createSpan({ cls: "name", text: `${label} · ${group.name}` });
    chip.createSpan({
      cls: "ob-bone-hint",
      text: `${group.conditions.length} 个条件 / ${group.logic.toUpperCase()}`,
    });
    const edit = chip.createEl("button", { text: "编辑" });
    edit.onclick = () => {
      new AxisConfigModal(this.app, group, onSave).open();
    };
    if (onDelete) {
      const remove = chip.createEl("button", { text: "删除" });
      remove.onclick = onDelete;
    }
  }
}
