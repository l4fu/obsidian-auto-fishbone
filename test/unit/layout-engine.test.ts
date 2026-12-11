import { LayoutEngine } from "../../src/render/LayoutEngine";
import { HEADING_LOGOS } from "../../src/render/Logos";
import { LAYOUT_VERSION, type FishboneData, type LayoutNode } from "../../src/model/types";
import { makeData, makeParallelData } from "../fixtures/data";

const engine = new LayoutEngine();

function overlaps(a: LayoutNode, b: LayoutNode): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

describe("LayoutEngine", () => {
  it("renders a heading, axis title, item cards and a horizontal spine", () => {
    const layout = engine.compute(makeData());
    expect(layout.nodes.some((n) => n.id === "heading" && n.kind === "heading")).toBe(true);
    expect(layout.nodes.some((n) => n.id === "title:axis-1")).toBe(true);
    expect(layout.nodes.some((n) => n.id === "i1" && n.kind === "item")).toBe(true);
    const spine = layout.lines.find((l) => l.id === "line:spine");
    expect(spine?.y1).toBe(spine?.y2);
    expect(spine?.y1).toBe(layout.spineY);
    const heading = layout.nodes.find((n) => n.id === "heading")!;
    const head = layout.lines.find((l) => l.id === "line:head");
    expect(head).toBeDefined();
    const logo = HEADING_LOGOS.origin;
    expect(head!.startBinding?.nodeId).toBe("heading");
    expect(head!.startBinding?.at).toEqual(logo.anchor);
    expect(head!.x1).toBeCloseTo(heading.x + heading.w * logo.anchor.x, 5);
    expect(head!.y1).toBeCloseTo(heading.y + heading.h * logo.anchor.y, 5);
    expect(head!.x2).toBe(spine!.x1);
    expect(head!.y2).toBe(spine!.y1);
    expect(layout.lines.some((l) => l.style.kind === "evolution")).toBe(false);
    expect(layout.nodes.some((n) => n.kind === "timeline")).toBe(true);
  });

  it("glues every big-bone root to a ratio point on the spine", () => {
    const layout = engine.compute(makeParallelData());
    const spine = layout.lines.find((l) => l.id === "line:spine")!;
    const bones = layout.lines.filter((l) => l.id.startsWith("line:bone:"));
    expect(bones).toHaveLength(2);
    for (const bone of bones) {
      expect(bone.startBinding?.nodeId).toBe("line:spine");
      const t = bone.startBinding!.t!;
      expect(t).toBeGreaterThanOrEqual(0);
      expect(t).toBeLessThanOrEqual(1);
      const x = spine.x1 + (spine.x2 - spine.x1) * t;
      const y = spine.y1 + (spine.y2 - spine.y1) * t;
      expect(Math.abs(bone.x1 - x)).toBeLessThan(1e-6);
      expect(Math.abs(bone.y1 - y)).toBeLessThan(1e-6);
    }
  });

  it("collapses fragments of one axis into a single big bone", () => {
    const data = makeData();
    const base = data.bones[0];
    data.bones = [
      base,
      { ...base, id: "b2", items: [{ id: "i2", label: "要点", text: "", time: "2023", sourceNoteId: "notes/2.md" }] },
      { ...base, id: "b3", items: [{ id: "i3", label: "要点", text: "", time: "2021", sourceNoteId: "notes/3.md" }] },
    ];
    const layout = engine.compute(data);
    expect(layout.lines.filter((l) => l.id.startsWith("line:bone:"))).toHaveLength(1);
    expect(layout.nodes.filter((n) => n.kind === "item")).toHaveLength(3);
  });

  it("uses parallel slants for upper and lower big bones", () => {
    const layout = engine.compute(makeParallelData());
    const bones = layout.lines.filter((l) => l.id.startsWith("line:bone:"));
    expect(bones).toHaveLength(2);
    const slopes = bones.map((l) => (l.y2 - l.y1) / (l.x2 - l.x1));
    expect(Math.abs(Math.abs(slopes[0]) - Math.abs(slopes[1]))).toBeLessThan(1e-6);
  });

  it("orders big bones by absolute time, earliest on the left in both shapes", () => {
    for (const shape of ["expand", "converge"] as const) {
      const data = makeParallelData();
      data.meta.shape = shape;
      const layout = engine.compute(data);
      const roots = layout.lines
        .filter((l) => l.id.startsWith("line:bone:"))
        .map((l) => ({ id: l.id, x: l.x1 }))
        .sort((a, b) => Number(a.id.split(":")[2]) - Number(b.id.split(":")[2]));
      // axis-1 starts in 2023, axis-2 in 2024.
      expect(roots[0].x).toBeLessThan(roots[1].x);
      expect(layout.nodes.find((n) => n.id === "title:axis-1")!.x).toBeLessThan(
        layout.nodes.find((n) => n.id === "title:axis-2")!.x,
      );
    }
  });

  it("attaches the earliest item in expand and the latest item in converge to the spine", () => {
    const make = (shape: "expand" | "converge") => {
      const data = makeData();
      data.meta.shape = shape;
      data.bones[0].items = [
        { id: "old", label: "旧", text: "", time: "2020", sourceNoteId: "notes/old.md" },
        { id: "mid", label: "中", text: "", time: "2022", sourceNoteId: "notes/mid.md" },
        { id: "new", label: "新", text: "", time: "2024", sourceNoteId: "notes/new.md" },
      ];
      return engine.compute(data);
    };
    const expand = make("expand");
    const converge = make("converge");
    const nearest = (model: ReturnType<typeof make>) =>
      model.nodes
        .filter((n) => n.kind === "item")
        .sort(
          (a, b) =>
            Math.abs(a.y + a.h / 2 - model.spineY) - Math.abs(b.y + b.h / 2 - model.spineY),
        )[0].id;
    expect(nearest(expand)).toBe("old");
    expect(nearest(converge)).toBe("new");
  });

  it("attaches a big bone to the top/bottom midpoint of its filter card", () => {
    const up = engine.compute(makeData());
    const upBone = up.lines.find((l) => l.id.startsWith("line:bone:"))!;
    const upTitle = up.nodes.find((n) => n.id === upBone.to)!;
    expect(upTitle.attach).toBe("bottom");
    expect(upBone.x2).toBe(upTitle.x + upTitle.w / 2);
    expect(upBone.y2).toBe(upTitle.y + upTitle.h);

    const downData = makeData();
    downData.bones[0].side = "down";
    const down = engine.compute(downData);
    const downBone = down.lines.find((l) => l.id.startsWith("line:bone:"))!;
    const downTitle = down.nodes.find((n) => n.id === downBone.to)!;
    expect(downTitle.attach).toBe("top");
    expect(downBone.x2).toBe(downTitle.x + downTitle.w / 2);
    expect(downBone.y2).toBe(downTitle.y);
  });

  it("persists a dragged bone root on its new spine ratio", () => {
    const data = makeParallelData();
    const base = engine.compute(data);
    const anchor = base.nodes.find((n) => n.id === "spine:bone:0")!;
    const bone = base.lines.find((l) => l.id === "line:bone:0")!;
    const dx = 60;
    data.layout = {
      layoutVersion: LAYOUT_VERSION,
      positions: { "spine:bone:0": { x: anchor.x + dx, y: anchor.y } },
      texts: {},
      hidden: [],
    };
    const moved = engine.compute(data);
    const movedBone = moved.lines.find((l) => l.id === "line:bone:0")!;
    expect(movedBone.startBinding!.t!).toBeGreaterThan(bone.startBinding!.t!);
    expect(Math.abs(movedBone.x1 - (bone.x1 + dx))).toBeLessThan(1e-6);
    expect(Math.abs(movedBone.y1 - base.spineY)).toBeLessThan(1e-6);
  });

  it("keeps every card non-overlapping, even with many items", () => {
    const data = makeData();
    data.bones[0].items = Array.from({ length: 40 }, (_, i) => ({
      id: `many-${i}`,
      label: "要点",
      text: "内容",
      time: "2024",
      sourceNoteId: `notes/${i}.md`,
    }));
    const cards = engine.compute(data).nodes.filter((n) => n.kind === "item");
    for (let i = 0; i < cards.length; i += 1) {
      for (let j = i + 1; j < cards.length; j += 1) {
        expect(overlaps(cards[i], cards[j])).toBe(false);
      }
    }
  });

  it("scales fishbone length across the whole slider without resizing cards", () => {
    const sizes: Record<string, { cardW: number; cardH: number; step: number; span: number }> = {};
    for (const spread of [0.8, 0.91, 1, 1.3, 1.5]) {
      const data = makeData();
      data.meta.spread = spread;
      data.bones[0].items = Array.from({ length: 24 }, (_, i) => ({
        id: `d-${spread}-${i}`,
        label: "要点",
        text: "内容",
        time: "2024",
        sourceNoteId: `notes/${i}.md`,
      }));
      const model = engine.compute(data);
      const cards = model.nodes.filter((n) => n.kind === "item");
      for (let i = 0; i < cards.length; i += 1) {
        for (let j = i + 1; j < cards.length; j += 1) {
          expect(overlaps(cards[i], cards[j])).toBe(false);
        }
      }
      const first = cards[0];
      const second = cards[1];
      sizes[String(spread)] = {
        cardW: first.w,
        cardH: first.h,
        step: Math.abs(second.y - first.y),
        span: model.width * model.height,
      };
    }
    for (const key of Object.keys(sizes)) {
      expect(sizes[key].cardW).toBe(sizes["1"].cardW);
      expect(sizes[key].cardH).toBe(sizes["1"].cardH);
    }
    expect(sizes["0.8"].step).toBeLessThan(sizes["1"].step);
    expect(sizes["1.5"].step).toBeGreaterThan(sizes["1"].step);
    expect(sizes["0.8"].span).toBeLessThan(sizes["1"].span);
    expect(sizes["1.5"].span).toBeGreaterThan(sizes["1"].span);
  });

  it("defaults to 100% and still understands the legacy three-tier density", () => {
    const plain = makeData();
    const explicitDefault = makeData();
    explicitDefault.meta.spread = 1;
    const a = engine.compute(plain);
    const b = engine.compute(explicitDefault);
    expect(a.width).toBe(b.width);
    expect(a.height).toBe(b.height);

    const compact = makeData();
    compact.meta.density = "compact";
    const migrated = engine.compute(compact);
    expect(migrated.width).toBeLessThan(b.width);
    expect(migrated.nodes.find((n) => n.kind === "item")?.w).toBe(
      b.nodes.find((n) => n.kind === "item")?.w,
    );
  });

  it("keeps manual positions when the fishbone length changes", () => {
    const data = makeData();
    data.meta.spread = 1;
    data.layout = {
      layoutVersion: LAYOUT_VERSION,
      positions: { i1: { x: 123, y: 456 } },
      texts: {},
      hidden: [],
    };
    data.meta.spread = 1.4;
    const node = engine.compute(data).nodes.find((n) => n.id === "i1");
    expect(node?.x).toBe(123);
    expect(node?.y).toBe(456);
  });

  it("applies current-version drag overrides but ignores legacy ones", () => {
    const data = makeData();
    data.layout = {
      layoutVersion: LAYOUT_VERSION,
      positions: { i1: { x: 7, y: 9 } },
      texts: {},
      hidden: [],
    };
    const moved = engine.compute(data).nodes.find((n) => n.id === "i1")!;
    expect({ x: moved.x, y: moved.y }).toEqual({ x: 7, y: 9 });

    data.layout = { positions: { i1: { x: 7, y: 9 } }, texts: {}, hidden: [] };
    const legacy = engine.compute(data).nodes.find((n) => n.id === "i1")!;
    expect(legacy.x).not.toBe(7);
  });

  it("mirrors the heading and attachment edge in converge mode", () => {
    const expand = engine.compute(makeData());
    const convergeData = makeData();
    convergeData.meta.shape = "converge";
    const converge = engine.compute(convergeData);
    expect(converge.heading.x).toBeGreaterThan(expand.heading.x);
    expect(converge.headingLogo).toBe("fish");
    const heading = converge.nodes.find((n) => n.id === "heading")!;
    expect(heading.attach).toBe("left");
    const head = converge.lines.find((l) => l.id === "line:head")!;
    const spine = converge.lines.find((l) => l.id === "line:spine")!;
    const logo = HEADING_LOGOS.fish;
    expect(head.x1).toBeCloseTo(heading.x + heading.w * logo.anchor.x, 5);
    expect(head.y1).toBeCloseTo(heading.y + heading.h * logo.anchor.y, 5);
    expect(head.x2).toBe(spine.x2);
    expect(head.y2).toBe(spine.y2);

    const bone = converge.lines.find((l) => l.id.startsWith("line:bone:"))!;
    const title = converge.nodes.find((n) => n.id === bone.to)!;
    expect(title.attach).toBe("bottom");
    expect(bone.x2).toBe(title.x + title.w / 2);
    expect(bone.y2).toBe(title.y + title.h);
    const t = bone.startBinding!.t!;
    expect(Math.abs(bone.x1 - (spine.x1 + (spine.x2 - spine.x1) * t))).toBeLessThan(1e-6);
    expect(Math.abs(bone.y1 - spine.y1)).toBeLessThan(1e-6);
  });

  it("keeps the spine arrow pointing right and bones glued after mirror", () => {
    // The renderer resolves a line's endpoints from its bindings, not from the
    // stored x1/x2. In converge mode the whole scene is mirrored, so a naive
    // x1/x2 swap without swapping the bindings flips the arrow back to the left
    // and evaluates every bone ratio against a reversed spine (bones detach).
    const expand = engine.compute(makeParallelData());
    const convergeData = makeParallelData();
    convergeData.meta.shape = "converge";
    const converge = engine.compute(convergeData);

    for (const model of [expand, converge]) {
      const spine = model.lines.find((l) => l.id === "line:spine")!;
      // Arrow marker-end sits on (x2, y2); it must point right in BOTH shapes.
      expect(spine.x1).toBeLessThan(spine.x2);
      expect(spine.style.kind).toBe("bone");
      if ("arrow" in spine.style) expect(spine.style.arrow).toBe(true);

      // Resolving the spine bindings (what the renderer actually draws) must
      // reproduce the stored left→right coordinates.
      const startAnchor = model.nodes.find((n) => n.id === spine.startBinding!.nodeId)!;
      const endAnchor = model.nodes.find((n) => n.id === spine.endBinding!.nodeId)!;
      expect(startAnchor.x).toBe(spine.x1);
      expect(endAnchor.x).toBe(spine.x2);

      const bones = model.lines.filter((l) => l.id.startsWith("line:bone:"));
      for (const bone of bones) {
        // Big-bone root binds to a ratio point ON the spine. Recomputed from
        // the RESOLVED spine endpoints it must land exactly on the stored bone
        // root — this is the hard "never detach" guarantee.
        const t = bone.startBinding!.t!;
        const resolvedX = spine.x1 + (spine.x2 - spine.x1) * t;
        const resolvedY = spine.y1 + (spine.y2 - spine.y1) * t;
        expect(Math.abs(bone.x1 - resolvedX)).toBeLessThan(1e-6);
        expect(Math.abs(bone.y1 - resolvedY)).toBeLessThan(1e-6);
      }
    }
  });

  it("keeps bones ordered early-left / late-right in both shapes", () => {
    for (const shape of ["expand", "converge"] as const) {
      const data = makeParallelData();
      data.meta.shape = shape;
      const layout = engine.compute(data);
      const bones = layout.lines.filter((l) => l.id.startsWith("line:bone:"));
      // makeParallelData gives axis-1 an earlier time than axis-2.
      const ordered = [...bones].sort((a, b) => a.x1 - b.x1);
      const keys = ordered.map((bone) => {
        const title = layout.nodes.find((n) => n.id === bone.to);
        return title?.boneId;
      });
      expect(keys).toEqual(["axis-1", "axis-2"]);
    }
  });

  it("renders a centred spine for an empty diagram", () => {
    const data = makeData({ timeline: [], bones: [], relations: [] });
    const layout = engine.compute(data);
    expect(layout.nodes.filter((n) => n.kind === "item")).toHaveLength(0);
    expect(Math.abs(layout.spineY - layout.height / 2)).toBeLessThan(1);
  });

  it("scales the artwork itself, not an empty SVG box, and keeps its port glued", () => {
    for (const shape of ["expand", "converge"] as const) {
      const data = makeData();
      data.meta.shape = shape;
      // A stale drag coordinate must never pull the artwork off the spine.
      data.layout = {
        layoutVersion: LAYOUT_VERSION,
        positions: { heading: { x: -999, y: -999 } },
        texts: {},
        hidden: [],
      };
      const scale = 1.25;
      data.meta.logoScale = scale;
      const layout = engine.compute(data);
      const heading = layout.nodes.find((n) => n.id === "heading")!;
      const head = layout.lines.find((l) => l.id === "line:head")!;
      const spine = layout.lines.find((l) => l.id === "line:spine")!;
      const logo = shape === "converge" ? HEADING_LOGOS.fish : HEADING_LOGOS.origin;

      // One uniform factor drives both dimensions: the SVG viewBox aspect
      // ratio is preserved, so the label never drifts off the black fill.
      expect(heading.w).toBe(Math.round(logo.defaultW * scale));
      expect(heading.h).toBe(Math.round(logo.defaultH * scale));
      expect(logo.label.x).toBeGreaterThan(0);
      expect(logo.label.y).toBeGreaterThan(0);
      expect(logo.label.x + logo.label.w).toBeLessThan(1);
      expect(logo.label.y + logo.label.h).toBeLessThan(1);
      expect(heading.x).not.toBe(-999);
      expect(head.startBinding?.nodeId).toBe("heading");
      expect(head.startBinding?.at).toEqual(logo.anchor);

      const portX = heading.x + heading.w * logo.anchor.x;
      const portY = heading.y + heading.h * logo.anchor.y;
      const spineX = shape === "converge" ? spine.x2 : spine.x1;
      expect(portX).toBeCloseTo(spineX, 5);
      expect(portY).toBeCloseTo(spine.y1, 5);
      expect(head.x1).toBeCloseTo(portX, 5);
      expect(head.y1).toBeCloseTo(portY, 5);
      expect(head.x2).toBeCloseTo(spineX, 5);
      expect(head.y2).toBeCloseTo(spine.y1, 5);
    }
  });

  it("does not draw cross-axis wikilinks even when links are enabled", () => {
    const data = makeParallelData();
    data.bones.push({
      ...data.bones[0],
      id: "b3",
      axisId: "axis-3",
      items: [{ id: "i9", label: "另一轴", text: "", time: "2024", sourceNoteId: "notes/9.md" }],
    });
    data.relations = [{ id: "wr-cross", from: "i1", to: "i9", type: "wikilink" }];
    expect(
      engine.compute(data, true).lines.filter((l) => l.style.kind === "wikilink"),
    ).toHaveLength(0);
  });
});
