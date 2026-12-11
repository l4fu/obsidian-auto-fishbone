import { TFile } from "obsidian";
import type { FilterCondition, FilterGroup } from "../model/types";
import { DataCollector } from "./DataCollector";

/** Evaluates one axis' condition group and produces its readable summary. */
export class AxisManager {
  constructor(private collector: DataCollector) {}

  async evaluate(group: FilterGroup): Promise<TFile[]> {
    if (!group.enabled || group.conditions.length === 0) return [];

    const lists = await Promise.all(
      group.conditions.map((condition) => this.collectCapped(condition)),
    );
    const result = new Map<string, TFile>();

    if (group.logic === "or") {
      for (const list of lists) for (const file of list) result.set(file.path, file);
    } else {
      const sets = lists.map((list) => new Set(list.map((file) => file.path)));
      for (const file of lists[0] ?? []) {
        if (sets.every((set) => set.has(file.path))) result.set(file.path, file);
      }
    }
    return Array.from(result.values());
  }

  summarize(group: FilterGroup): string {
    if (group.conditions.length === 0) return "（无条件）";
    const separator = group.logic === "and" ? " 且 " : " 或 ";
    return group.conditions.map((condition) => this.describe(condition)).join(separator);
  }

  private async collectCapped(condition: FilterCondition): Promise<TFile[]> {
    return this.collector.collect(condition);
  }

  private describe(condition: FilterCondition): string {
    const expression = condition.expression.trim();
    switch (condition.kind) {
      case "bases":
        return `bases:${expression}`;
      case "folder":
        return `path:${expression}`;
      case "path":
        return `path:/${expression}/`;
      case "file-extension":
        return `ext:${expression}`;
      case "note-property":
        return `prop:${expression}`;
      case "tag":
        return expression.startsWith("#") ? expression : `#${expression}`;
      case "filename-regex":
        return `name:/${expression}/`;
      case "text-search":
        return `text:${expression}`;
      case "manual":
        return `manual(${expression.length > 24 ? expression.slice(0, 24) + "…" : expression})`;
      default:
        return expression;
    }
  }
}
