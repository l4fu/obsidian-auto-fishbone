import type { NoteRecord } from "../model/types";

/** Pure string-template rendering — no inference, no external calls. */
export class FieldMapper {
  render(template: string, note: NoteRecord): string {
    let output = template;
    output = output.replace(/\{\{frontmatter\.([A-Za-z0-9_.\-]+)\}\}/g, (_match, key: string) => {
      const value = this.lookup(note.fields, key);
      return value === undefined || value === null ? "" : String(value);
    });
    output = output
      .replace(/\{\{title\}\}/g, note.basename)
      .replace(/\{\{date\}\}/g, note.time)
      .replace(
        /\{\{tags\}\}/g,
        note.tags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" "),
      )
      .replace(/\{\{excerpt\}\}/g, note.excerpt);
    return output;
  }

  excerpt(content: string, maxLength: number): string {
    const firstParagraph = content.split(/\n\s*\n/)[0]?.trim() ?? "";
    if (maxLength <= 0) return firstParagraph;
    return firstParagraph.length > maxLength
      ? firstParagraph.slice(0, maxLength) + "…"
      : firstParagraph;
  }

  private lookup(fields: Record<string, unknown>, dottedKey: string): unknown {
    let cursor: unknown = fields;
    for (const part of dottedKey.split(".")) {
      if (cursor === null || typeof cursor !== "object") return undefined;
      cursor = (cursor as Record<string, unknown>)[part];
    }
    return cursor;
  }
}
