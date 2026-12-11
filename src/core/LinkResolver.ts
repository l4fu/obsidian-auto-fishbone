import { App, TFile } from "obsidian";
import type { NoteRecord, Relation } from "../model/types";
import { uid } from "../model/types";

/** Builds wikilink relations from Obsidian's own metadata cache. */
export class LinkResolver {
  constructor(private app: App) {}

  resolve(notes: NoteRecord[], itemIdByPath: Map<string, string>): Relation[] {
    const relations: Relation[] = [];
    const seen = new Set<string>();

    for (const note of notes) {
      const from = itemIdByPath.get(note.path);
      if (!from) continue;
      const abstract = this.app.vault.getAbstractFileByPath(note.path);
      if (!(abstract instanceof TFile)) continue;
      const cache = this.app.metadataCache.getFileCache(abstract);
      for (const link of cache?.links ?? []) {
        const target = this.app.metadataCache.getFirstLinkpathDest(link.link, note.path);
        if (!target) continue;
        const to = itemIdByPath.get(target.path);
        if (!to || to === from) continue;
        const key = [from, to].sort().join("|");
        if (seen.has(key)) continue;
        seen.add(key);
        relations.push({ id: uid("rel"), from, to, type: "wikilink", label: "双链" });
      }
    }
    return relations;
  }
}
