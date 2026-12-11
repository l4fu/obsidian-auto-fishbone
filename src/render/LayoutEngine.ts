import type {
  FishboneData,
  Item,
  LayoutLine,
  LayoutModel,
  LayoutNode,
  Theme,
} from "../model/types";
import { clampSpread, LAYOUT_VERSION, spreadFromDensity } from "../model/types";
import { clampLogoScale, headingLogoFor } from "./Logos";

/**
 * One fixed geometry profile. The length slider (`meta.spread`) scales only
 * length-related gaps — never card/title/head sizes and never font sizes.
 * Its range is clamped so the collision-free invariants always hold:
 *   cardStep > cardH   (vertical slots never overlap)
 *   spacing  > cardW   (adjacent bones never overlap)
 *   headSpace > head x + head w (fish head never touches the spine start)
 */
interface GeometryProfile {
  cardW: number;
  cardH: number;
  titleW: number;
  titleH: number;
  cardStep: number;
  titleGap: number;
  slant: number;
  headSpace: number;
  spacing: number;
  spinePad: number;
  headW: number;
  headH: number;
  minWidth: number;
  minHeight: number;
}

interface AxisGroup {
  key: string;
  axisName: string;
  filterSummary: string;
  side: "up" | "down";
  theme: Theme;
  items: Item[];
  times: string[];
}

/**
 * Fishbone layout faithful to docs/鱼骨效果模型.html, with two hard rules:
 *
 *  1. Every big bone uses the SAME fixed slant (SLANT px right per 1 px up/down),
 *     so all upper bones are parallel to each other and all lower bones are
 *     parallel to each other. Bone length grows with the card count instead of
 *     the angle changing, which is what previously produced a messy fan.
 *  2. Cards are quantised to CARD_STEP vertical slots and CARD_W wide. Since
 *     CARD_STEP > CARD_H and SPACING > CARD_W, cards can never overlap in the
 *     deterministic layout. Dragging is still unrestricted; "reset view"
 *     clears the drag overrides and returns to this parallel, collision-free
 *     layout.
 *
 * Cards show only the document title (or "title - section") and the document
 * link; the axis title card at the bone tip carries the filter conditions.
 */
export class LayoutEngine {
  /** Baseline geometry: the original loose layout, i.e. spread = 100%. */
  private static readonly BASE: GeometryProfile = {
    cardW: 230, cardH: 76, titleW: 230, titleH: 76,
    cardStep: 104, titleGap: 52, slant: 0.4,
    headSpace: 450, spacing: 470, spinePad: 120,
    headW: 240, headH: 92, minWidth: 1200, minHeight: 900,
  };

  /** Build geometry for one diagram. Only gaps/bone length follow `spread`. */
  private static profile(spread: number): GeometryProfile {
    const base = LayoutEngine.BASE;
    return {
      ...base,
      cardStep: base.cardStep * spread,
      titleGap: base.titleGap * spread,
      spacing: base.spacing * spread,
      headSpace: base.headSpace * spread,
      spinePad: base.spinePad * spread,
      minWidth: Math.round(base.minWidth * spread),
      minHeight: Math.round(base.minHeight * spread),
    };
  }

  compute(data: FishboneData, showLinks = false): LayoutModel {
    const rawSpread = data.meta.spread ?? spreadFromDensity(data.meta.density);
    const spread = clampSpread(rawSpread);
    const P = LayoutEngine.profile(spread);
    const overrides = data.layout;
    // Layout v1 used a completely different geometry (timeline scatter). Ignore
    // its coordinates so an older file opens with a clean deterministic fishbone.
    const legacy = overrides?.layoutVersion !== LAYOUT_VERSION;
    const hidden = new Set(
      legacy
        ? []
        : [...(overrides?.hidden ?? []), ...(overrides?.deletedCards ?? [])],
    );
    const positions = legacy ? {} : (overrides?.positions ?? {});
    const texts = overrides?.texts ?? {};
    const sizes = overrides?.sizes ?? {};
    const cardStyles = overrides?.cardStyles ?? {};
    const themeOf = (id: string, baseTheme?: Theme): Theme | undefined => {
      const style = cardStyles[id];
      if (!style) return baseTheme;
      return {
        bg: style.bg ?? baseTheme?.bg ?? "#ffffff",
        border: style.border ?? baseTheme?.border ?? "#1e1e1e",
        text: style.text ?? baseTheme?.text ?? "#1e1e1e",
      };
    };

    // ---- 1. Aggregate bones by axis -------------------------------------
    // StructureBuilder may split one sub-axis across several time anchors; a
    // fishbone has exactly one big bone per sub-axis, so merge them back.
    const groups: AxisGroup[] = [];
    const byKey = new Map<string, AxisGroup>();
    for (const bone of data.bones) {
      if (hidden.has(bone.id)) continue;
      const key = bone.axisId || bone.id;
      let group = byKey.get(key);
      if (!group) {
        group = {
          key,
          axisName: bone.axisName,
          filterSummary: bone.filterSummary,
          side: bone.side,
          theme: bone.theme,
          items: [],
          times: [],
        };
        byKey.set(key, group);
        groups.push(group);
      }
      for (const item of bone.items) {
        if (hidden.has(item.id)) continue;
        group.items.push(item);
        if (item.time) group.times.push(item.time);
      }
    }
    // Absolute time order left→right: the earliest time seen on a big bone
    // decides its slot. Items on a bone are ordered by which end touches the
    // spine: the earliest card sits at the root in expand (推演型), the latest
    // card sits at the root in converge (汇聚型).
    const converge = data.meta.shape === "converge";
    // The fixed start artwork carries its own connector port. Its size can be
    // overridden by the user; the port stays glued to the spine at all times.
    const logo = headingLogoFor(data.meta.shape);
    // The heading artwork scales uniformly. Its SVG keeps the viewBox aspect
    // ratio, so the label rectangle always lands on the black fill and the
    // connector port stays at the exact normalized anchor on the spine.
    const logoScale = clampLogoScale(data.meta.logoScale);
    const headW = Math.max(60, Math.round(logo.defaultW * logoScale));
    const headH = Math.max(24, Math.round(logo.defaultH * logoScale));
    const logoAx = logo.anchor.x;
    const logoAy = logo.anchor.y;
    const earliest = (group: AxisGroup) =>
      group.times.length
        ? Math.min(...group.times.map((time) => LayoutEngine.timeValue(time)))
        : Number.POSITIVE_INFINITY;
    groups.sort(
      (a, b) => earliest(a) - earliest(b) || a.key.localeCompare(b.key),
    );
    for (const group of groups) {
      group.items.sort((a, b) => {
        const diff =
          LayoutEngine.timeValue(b.time) - LayoutEngine.timeValue(a.time);
        return converge ? diff : -diff;
      });
    }

    // Distance from the spine to the bone tip = the near edge of the filter
    // card. The card itself extends one TITLE_H further outward and is centred
    // on the tip, so the bone ends on its TOP/BOTTOM edge midpoint.
    const boneLength = (n: number) =>
      n * P.cardStep +
      P.cardH / 2 +
      P.titleGap;
    const contentDepth = (n: number) => boneLength(n) + P.titleH;

    const maxLength = (side: "up" | "down") =>
      Math.max(0, ...groups.filter((g) => g.side === side).map((g) => contentDepth(g.items.length)));
    const upDepth = maxLength("up");
    const downDepth = maxLength("down");
    const height = Math.max(
      P.minHeight,
      upDepth + downDepth + 2 * P.spinePad,
    );
    // Centre the content vertically; an empty diagram gets a centred spine.
    const spineY = upDepth + (height - upDepth - downDepth) / 2;

    // The expanding origin hangs to the left of the spine start; keep a margin
    // even when the artwork is enlarged. The converging fish head hangs to the
    // right of the spine end, so reserve that overhang inside the canvas.
    // The artwork's left port occupies `logoAx * headW` before the spine
    // start; its right body occupies `(1-logoAx)*headW` after the spine end
    // in converge mode. Reserve both so a scaled-up logo never clips.
    const leftPort = Math.round(logoAx * headW);
    const rightPort = Math.round((1 - logoAx) * headW);
    const headSpace = Math.max(
      P.headSpace,
      leftPort + 60,
      converge ? rightPort + 80 : 0,
    );
    let maxTipX = 0;
    groups.forEach((group, index) => {
      // converge mirrors the whole layout; reverse the pre-mirror slot so the
      // early→late order still reads left→right after reflection.
      const slot = converge ? groups.length - 1 - index : index;
      const spineX = headSpace + slot * P.spacing;
      maxTipX = Math.max(maxTipX, spineX + P.slant * boneLength(group.items.length));
    });
    const rightOverhang = converge ? rightPort : 0;
    const width = Math.max(
      P.minWidth,
      maxTipX + P.titleW / 2 + 40,
      maxTipX + 100 + rightOverhang,
    );

    const nodes: LayoutNode[] = [];
    const lines: LayoutLine[] = [];
    const anchor = (id: string, x: number, y: number, boneIndex?: number): LayoutNode => ({
      id,
      x,
      y,
      w: 0,
      h: 0,
      kind: "anchor",
      label: "",
      boneIndex,
    });
    const addLine = (
      id: string,
      from: string,
      to: string,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      style: LayoutLine["style"],
      startBinding?: LayoutLine["startBinding"],
      endBinding?: LayoutLine["endBinding"],
    ) => lines.push({ id, from, to, x1, y1, x2, y2, style, startBinding, endBinding });

    const spineStartX = headSpace - 60;
    const spineEndX = converge ? width - 40 - rightOverhang : width - 60;
    const spineRatio = (x: number) =>
      Math.max(0, Math.min(1, (x - spineStartX) / (spineEndX - spineStartX || 1)));

    // ---- 2. Horizontal spine --------------------------------------------
    // The start artwork is placed AFTER the optional mirror so its connector
    // port can be glued to the physical spine end of either shape.
    const headingOverride = texts.heading;
    const headingVisible = !hidden.has("heading");

    nodes.push(anchor("spine:start", spineStartX, spineY));
    nodes.push(anchor("spine:end", spineEndX, spineY));
    addLine(
      "line:spine",
      "spine:start",
      "spine:end",
      spineStartX,
      spineY,
      spineEndX,
      spineY,
      { kind: "bone", color: "#2c3e50", width: 4, arrow: true },
      { nodeId: "spine:start" },
      { nodeId: "spine:end" },
    );
    // ---- 4. One slanted big bone per sub-axis ---------------------------
    const itemNodeById = new Map<string, LayoutNode>();
    const itemGroupById = new Map<string, string>();

    groups.forEach((group, index) => {
      const up = group.side === "up";
      const sign = up ? -1 : 1;
      const slot = converge ? groups.length - 1 - index : index;
      const spineX = headSpace + slot * P.spacing;
      const length = boneLength(group.items.length);
      // Fixed SLANT: dx = SLANT * dy for every bone -> all bones are parallel.
      const tipX = spineX + P.slant * length;
      const tipY = spineY + sign * length;

      const boneAnchorId = `spine:bone:${index}`;
      const tipAnchorId = `spine:tip:${index}`;
      nodes.push(anchor(boneAnchorId, spineX, spineY, index));
      nodes.push(anchor(tipAnchorId, tipX, tipY, index));

      // Time tick sitting just under the spine at this bone's attachment.
      const tick = this.timeLabel(group);
      if (tick) {
        nodes.push({
          id: `tick:${index}`,
          x: spineX,
          y: spineY + 16,
          w: 120,
          h: 22,
          kind: "timeline",
          label: tick,
          boneIndex: index,
        });
      }

      // Outermost title card: axis name + filter summary (conditions live at
      // the far end of the bone). It is centred on the tip and extends further
      // away from the spine, so the bone meets its BOTTOM edge for upper bones
      // and its TOP edge for lower bones — never a left/right edge.
      const titleAttach = up ? "bottom" : "top";
      const titleX = tipX - P.titleW / 2;
      const titleY = up ? tipY - P.titleH : tipY;
      const titleOverride = texts[`title:${group.key}`];
      const titleNode: LayoutNode = {
        id: `title:${group.key}`,
        x: titleX,
        y: titleY,
        w: P.titleW,
        h: P.titleH,
        kind: "title",
        label: titleOverride?.label ?? group.axisName,
        summary: titleOverride?.summary ?? group.filterSummary,
        theme: themeOf(`title:${group.key}`, group.theme),
        boneId: group.key,
        boneIndex: index,
        axisName: group.axisName,
        attach: titleAttach,
        cardStyle: cardStyles[`title:${group.key}`],
      };
      nodes.push(titleNode);

      // Endpoint is the midpoint of the facing horizontal edge. The renderer
      // resolves the binding from `attach`, so dragging the card keeps the
      // bone glued to that edge midpoint.
      const titleAttachX = tipX;
      const titleAttachY = tipY;
      // Clean straight line, colored per axis.
      addLine(
        `line:bone:${index}`,
        boneAnchorId,
        titleNode.id,
        spineX,
        spineY,
        titleAttachX,
        titleAttachY,
        { kind: "bone", color: group.theme.border, width: 3 },
        // Root is glued to a ratio point ON the spine line itself, not merely
        // to a nearby invisible anchor. This is the hard guarantee that a big
        // bone can never detach from the main spine while anything is dragged.
        { nodeId: "line:spine", t: spineRatio(spineX) },
      );

      // Note cards mounted along the big bone at fixed vertical slots. Both the
      // card and its mounting point advance by SLANT per step, so the short
      // connector stays horizontal and all connectors remain parallel.
      group.items.forEach((item, itemIndex) => {
        const offset = (itemIndex + 1) * P.cardStep;
        const ptX = spineX + P.slant * offset; // point on the bone
        const ptY = spineY + sign * offset;
        const cardX = ptX - P.cardW - 26;
        const cardY = ptY - P.cardH / 2;

        const override = texts[item.id];
        const node: LayoutNode = {
          id: item.id,
          x: cardX,
          y: cardY,
          w: P.cardW,
          h: P.cardH,
          kind: "item",
          // Cards carry only the document title (optionally "title - section")
          // and the document link; no excerpts, labels or timestamps.
          label: override?.label ?? item.label,
          summary: override ? (override.summary ?? "") : item.text,
          theme: themeOf(item.id, group.theme),
          sourceNoteId: item.sourceNoteId,
          boneId: group.key,
          boneIndex: index,
          axisName: group.axisName,
          attach: "right",
          cardStyle: cardStyles[item.id],
        };
        nodes.push(node);
        itemNodeById.set(item.id, node);
        itemGroupById.set(item.id, group.key);

        // Short horizontal dashed line from the card's right edge to the bone.
        // Bone end is snapped to a ratio point along the big bone; card end is
        // snapped to the card's right edge. Both reflow while dragging, so the
        // connector stays glued even after the bone or the card is moved.
        addLine(
          `line:item:${item.id}`,
          boneAnchorId,
          item.id,
          ptX,
          ptY,
          cardX + P.cardW,
          cardY + P.cardH / 2,
          { kind: "item-link", color: group.theme.border, width: 1.5, dash: "3,3" },
          { nodeId: `line:bone:${index}`, t: offset / length },
          { nodeId: item.id },
        );
      });

    });

    // ---- 5. Optional wikilink curves, same bone only --------------------
    // Cross-bone links are deliberately omitted: they are what turned the
    // canvas into a web of crossing lines. Keep the drawing readable.
    if (showLinks) {
      for (const relation of data.relations) {
        if (relation.type !== "wikilink") continue;
        const from = itemNodeById.get(relation.from);
        const to = itemNodeById.get(relation.to);
        if (!from || !to) continue;
        if (itemGroupById.get(relation.from) !== itemGroupById.get(relation.to)) continue;
        addLine(
          `line:rel:${relation.id}`,
          from.id,
          to.id,
          from.x + from.w,
          from.y + from.h / 2,
          to.x + to.w,
          to.y + to.h / 2,
          { kind: "wikilink", color: "#9aa5b1", width: 2, curve: true },
        );
      }
    }

    // ---- 6. Manual drag overrides (current layout version only) ---------
    // Coordinates are stored in the SAME space the user sees, i.e. after the
    // converge mirror, so the overrides must be applied last. Every line
    // endpoint is shifted by its parent node's delta, which keeps a dragged
    // card's connector attached from the very first render.
    let model: LayoutModel = {
      width,
      height,
      spineY,
      heading: { x: 40, y: spineY, name: data.meta.topic, color: "#2c3e50" },
      nodes,
      lines,
    };
    if (converge) model = this.mirror(model);

    // Manual width/height overrides from the inspector are applied after the
    // mirror, so both shapes use the same left/top anchor.
    for (const node of model.nodes) {
      const size = sizes[node.id];
      if (!size) continue;
      node.w = Math.max(40, Math.round(size.w));
      node.h = Math.max(24, Math.round(size.h));
    }

    // ---- 6. Fixed start artwork + zero-length glue to the spine ---------
    if (headingVisible) {
      // After mirroring, `spine:start` is the physical right end in converge
      // mode and the left end in expand mode. Both logos anchor there.
      const spinePoint = model.nodes.find((node) => node.id === "spine:start");
      if (spinePoint) {
        const headingX = spinePoint.x - logoAx * headW;
        const headingY = spinePoint.y - logoAy * headH;
        const headingNode: LayoutNode = {
          id: "heading",
          x: headingX,
          y: headingY,
          w: headW,
          h: headH,
          kind: "heading",
          label: headingOverride?.label ?? data.meta.topic,
          summary: headingOverride?.summary ?? this.describeMainAxis(data),
          theme: themeOf("heading", {
            bg: "transparent",
            border: "#000000",
            text: "#ffffff",
          }),
          cardStyle: cardStyles.heading,
          attach: converge ? "left" : "right",
        };
        model.nodes.push(headingNode);
        model.lines.push({
          id: "line:head",
          from: "heading",
          to: "spine:start",
          x1: spinePoint.x,
          y1: spinePoint.y,
          x2: spinePoint.x,
          y2: spinePoint.y,
          style: { kind: "bone", color: "#2c3e50", width: 0 },
          startBinding: { nodeId: "heading", at: { ...logo.anchor } },
          endBinding: { nodeId: "spine:start" },
        });
        model.heading = {
          x: headingX + headW / 2,
          y: headingY + headH / 2,
          name: headingNode.label,
          color: "#2c3e50",
        };
        model.headingLogo = logo.kind;
        model.headingAnchor = { ...logo.anchor };
      }
    }

    const deltaById = new Map<string, { dx: number; dy: number }>();
    for (const node of model.nodes) {
      // The artwork is derived from its spine port; a stale drag coordinate
      // must never be able to pull it off the main spine.
      if (node.id === "heading") continue;
      const pos = positions[node.id];
      if (!pos) continue;
      deltaById.set(node.id, { dx: pos.x - node.x, dy: pos.y - node.y });
      node.x = pos.x;
      node.y = pos.y;
    }
    for (const line of model.lines) {
      const fromDelta = deltaById.get(line.from);
      const toDelta = deltaById.get(line.to);
      if (fromDelta) {
        line.x1 += fromDelta.dx;
        line.y1 += fromDelta.dy;
      }
      if (toDelta) {
        line.x2 += toDelta.dx;
        line.y2 += toDelta.dy;
      }
    }

    // ---- 7. Main spine tail override ------------------------------------
    // The free end of the spine (spine:end) can be trimmed so a long bare
    // axis left behind by dragged bones disappears. It is clamped to stay
    // beyond the outermost bone root, so no bone ever detaches. This is an
    // absolute visible-space X, applied after the mirror and after drags.
    const spineLine = model.lines.find((line) => line.id === "line:spine");
    const spineStartNode = model.nodes.find((node) => node.id === "spine:start");
    const spineEndNode = model.nodes.find((node) => node.id === "spine:end");
    if (spineLine && spineStartNode && spineEndNode) {
      const headX = spineStartNode.x;
      const defaultTailX = spineEndNode.x;
      const boneXs = model.nodes
        .filter((node) => /^spine:bone:\d+$/.test(node.id))
        .map((node) => node.x);
      const toRight = defaultTailX >= headX;
      const minX = toRight
        ? (boneXs.length ? Math.max(...boneXs) : headX) + 60
        : defaultTailX;
      const maxX = toRight
        ? defaultTailX
        : (boneXs.length ? Math.min(...boneXs) : headX) - 60;
      const requested = overrides?.spineEndX;
      const tailX =
        typeof requested === "number" && Number.isFinite(requested)
          ? Math.max(minX, Math.min(maxX, requested))
          : defaultTailX;
      spineEndNode.x = tailX;
      if (spineLine.startBinding?.nodeId === "spine:end") spineLine.x1 = tailX;
      if (spineLine.endBinding?.nodeId === "spine:end") spineLine.x2 = tailX;
      model.spineTail = {
        headX,
        tailX,
        defaultTailX,
        trimmedX: toRight ? minX : maxX,
        minX,
        maxX,
      };
    }

    // A saved big-bone drag slides its spine anchor along the main spine. The
    // ratio binding must follow that final anchor position, otherwise the
    // renderer would snap the root back to the original point on reload.
    if (spineLine) {
      const span = spineLine.x2 - spineLine.x1 || 1;
      for (const line of model.lines) {
        const binding = line.startBinding;
        if (binding?.nodeId !== "line:spine" || binding.t === undefined) continue;
        const anchorNode = model.nodes.find((node) => node.id === line.from);
        if (!anchorNode) continue;
        const t = Math.max(0, Math.min(1, (anchorNode.x - spineLine.x1) / span));
        binding.t = t;
        line.x1 = spineLine.x1 + (spineLine.x2 - spineLine.x1) * t;
        line.y1 = spineLine.y1 + (spineLine.y2 - spineLine.y1) * t;
      }
    }
    return model;
  }

  /** Reflect the whole layout horizontally for the converge (head-on-right) shape. */
  private mirror(model: LayoutModel): LayoutModel {
    const flip = (x: number) => model.width - x;
    const nodes = model.nodes.map((node) => ({
      ...node,
      x: flip(node.x + node.w),
      attach:
        node.attach === "right"
          ? ("left" as const)
          : node.attach === "left"
            ? ("right" as const)
            : node.attach,
    }));
    const lines = model.lines.map((line) => {
      const next: LayoutLine = {
        ...line,
        x1: flip(line.x1),
        x2: flip(line.x2),
        startBinding: line.startBinding ? { ...line.startBinding } : undefined,
        endBinding: line.endBinding ? { ...line.endBinding } : undefined,
      };
      // The spine's own anchor nodes were mirrored together with everything
      // else, so a ratio originally measured from `spine:start` now sits at
      // 1-t of the reflected line. Inverting it keeps every big-bone root
      // glued to the very same physical point on the main spine.
      for (const binding of [next.startBinding, next.endBinding]) {
        if (binding?.nodeId === "line:spine" && binding.t !== undefined) {
          binding.t = 1 - binding.t;
        }
      }
      // The main spine's arrow must point right in BOTH shapes (the reference
      // model always draws `marker-end` on the right). The renderer recomputes
      // endpoints from startBinding/endBinding via lineEndpoints(), so swapping
      // only x1/x2 is not enough — the bindings must be swapped as well. If the
      // bindings are left in place they win over the coordinates, flipping the
      // arrow back to the left AND evaluating every big-bone ratio against a
      // reversed spine, which is what made the bones detach from the spine.
      if (line.style.kind === "bone" && line.style.arrow && next.x1 > next.x2) {
        [next.x1, next.x2] = [next.x2, next.x1];
        [next.y1, next.y2] = [next.y2, next.y1];
        [next.startBinding, next.endBinding] = [next.endBinding, next.startBinding];
      }
      return next;
    });
    return {
      ...model,
      // The real heading is re-anchored after the mirror; keep a finite
      // placeholder here so models without a heading still stay valid.
      heading: { ...model.heading, x: flip(model.heading.x) },
      nodes,
      lines,
    };
  }

  /** Comparable absolute timestamp for YYYY / YYYY-MM / YYYY-MM-DD and ISO dates. */
  private static timeValue(time?: string): number {
    if (!time) return Number.POSITIVE_INFINITY;
    const text = time.trim();
    const match = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/.exec(text);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2] ?? 1);
      const day = Number(match[3] ?? 1);
      return Date.UTC(year, month - 1, day);
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY;
  }

  private describeMainAxis(data: FishboneData): string {
    const main = data.meta?.rules?.mainAxis;
    if (!main) return "";
    const exprs = (main.conditions ?? []).map((c) => c.expression).filter(Boolean);
    const joiner = main.logic === "and" ? " 且 " : " 或 ";
    const text = `${main.name ?? "主轴"}${exprs.length ? "：" + exprs.join(joiner) : ""}`;
    return text.length > 76 ? `${text.slice(0, 74)}…` : text;
  }

  private timeLabel(group: AxisGroup): string {
    const times = Array.from(new Set(group.times)).filter(Boolean).sort();
    if (!times.length) return "";
    const short = (t: string) => (t.length > 7 ? t.slice(5) : t);
    if (times.length === 1) return short(times[0]);
    return `${short(times[0])} ~ ${short(times[times.length - 1])}`;
  }
}
