import { FieldMapper } from "../../src/core/FieldMapper";
import { makeNote } from "../fixtures/data";

describe("FieldMapper", () => {
  const mapper = new FieldMapper();

  it("renders built-in placeholders", () => {
    const note = makeNote({ time: "2024", basename: "Transformer 论文", excerpt: "摘要" });
    expect(mapper.render("{{date}} · {{title}} · {{excerpt}}", note)).toBe(
      "2024 · Transformer 论文 · 摘要",
    );
  });

  it("resolves dotted frontmatter keys and omits missing ones", () => {
    const note = makeNote({ fields: { tech: { name: "Transformer" }, year: 2024 } });
    expect(mapper.render("{{frontmatter.tech.name}} / {{frontmatter.missing}}", note)).toBe(
      "Transformer / ",
    );
  });

  it("prefixes tags without a leading #", () => {
    const note = makeNote({ tags: ["机器学习", "#论文"] });
    expect(mapper.render("{{tags}}", note)).toBe("#机器学习 #论文");
  });

  it("takes the first paragraph for excerpts", () => {
    expect(mapper.excerpt("段落一。\n\n段落二。", 8)).toBe("段落一。");
  });

  it("truncates long excerpts with an ellipsis", () => {
    expect(mapper.excerpt("段落一。", 2)).toBe("段落…");
    expect(mapper.excerpt("段落一。", 0)).toBe("段落一。");
  });
});
