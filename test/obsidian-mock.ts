/** Minimal Obsidian stubs for local smoke tests. */
export class TFile {
  path: string;
  basename: string;
  extension: string;
  stat: { ctime: number; mtime: number };

  constructor(path = "") {
    this.path = path;
    const name = path.split("/").pop() ?? "";
    const dot = name.lastIndexOf(".");
    this.extension = dot > 0 ? name.slice(dot + 1) : "";
    this.basename = dot > 0 ? name.slice(0, dot) : name;
    this.stat = { ctime: Date.now(), mtime: Date.now() };
  }
}

export class App {}
export class TFolder {}
export class MetadataCache {}
export class Vault {}
export class Notice {}
export class Plugin {}
export class Modal {}
export class ItemView {}
export class PluginSettingTab {}
export class Setting {}
export class WorkspaceLeaf {}
export class MarkdownView {}
