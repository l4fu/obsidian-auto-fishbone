/**
 * Renders a small SVG preview of a library item's shapes. Used by the material
 * library picker (so every element is visible before insertion) and by the
 * canvas "stamp" cursor while placing a selected item. Purely local — no
 * network, no external assets.
 */
import type { IconShape } from "../model/types";
import { logoByFileId } from "./Logos";

const SVG_NS = "http://www.w3.org/2000/svg";

/** Bounding box of every shape, including arrow/line points. */
function boundsOf(shapes: IconShape[]): { x: number; y: number; w: number; h: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of shapes) {
    include(s.x, s.y);
    include(s.x + (s.w || 0), s.y + (s.h || 0));
    for (const p of s.points ?? []) {
      if (p.length >= 2) include(s.x + p[0], s.y + p[1]);
    }
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 1, h: 1 };
  return {
    x: minX,
    y: minY,
    w: Math.max(1, maxX - minX),
    h: Math.max(1, maxY - minY),
  };
}

function el(tag: string, attrs: Record<string, string>): SVGElement {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

/**
 * Build an <svg> thumbnail of a library item. Shapes are drawn inside a
 * viewBox fitted to their bounds with a small padding; the caller controls the
 * rendered size through width/height.
 */
export function libraryThumbnailSvg(shapes: IconShape[], size = 56): SVGSVGElement {
  const svg = el("svg", {
    viewBox: "0 0 0 0",
    width: String(size),
    height: String(size),
    class: "ob-bone-lib-thumb",
    "aria-hidden": "true",
  }) as SVGSVGElement;
  const b = boundsOf(shapes);
  const pad = Math.max(4, Math.max(b.w, b.h) * 0.08);
  svg.setAttribute(
    "viewBox",
    `${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}`,
  );

  const defs = el("defs", {});
  const marker = el("marker", {
    id: "ob-bone-thumb-arrow",
    viewBox: "0 0 10 10",
    refX: "8",
    refY: "5",
    markerWidth: "5",
    markerHeight: "5",
    orient: "auto",
  });
  marker.appendChild(el("path", { d: "M 0 0 L 10 5 L 0 10 z", fill: "#5c7cfa" }));
  defs.appendChild(marker);
  svg.appendChild(defs);

  for (const s of shapes) {
    if (s.type === "image") {
      const logo = logoByFileId(s.imageId);
      if (logo) {
        svg.appendChild(
          el("image", {
            x: String(s.x),
            y: String(s.y),
            width: String(Math.max(1, s.w)),
            height: String(Math.max(1, s.h)),
            href: logo.dataUri,
            preserveAspectRatio: "xMidYMid meet",
          }),
        );
      }
      continue;
    }
    const stroke = s.color || "#5c7cfa";
    const fill = s.fill || "transparent";
    const sw = String(s.strokeWidth || 1.5);
    const common: Record<string, string> = {
      stroke,
      "stroke-width": sw,
      fill,
      opacity: String(s.opacity ?? 1),
    };
    if (s.type === "rectangle") {
      svg.appendChild(
        el("rect", { ...common, x: String(s.x), y: String(s.y), width: String(s.w), height: String(s.h) }),
      );
    } else if (s.type === "ellipse") {
      svg.appendChild(
        el("ellipse", {
          ...common,
          cx: String(s.x + s.w / 2),
          cy: String(s.y + s.h / 2),
          rx: String(s.w / 2),
          ry: String(s.h / 2),
        }),
      );
    } else if (s.type === "diamond") {
      const pts = [
        `${s.x + s.w / 2},${s.y}`,
        `${s.x + s.w},${s.y + s.h / 2}`,
        `${s.x + s.w / 2},${s.y + s.h}`,
        `${s.x},${s.y + s.h / 2}`,
      ].join(" ");
      svg.appendChild(el("polygon", { ...common, points: pts }));
    } else if (s.type === "line" || s.type === "arrow") {
      const pts = s.points ?? [
        [s.x, s.y],
        [s.x + s.w, s.y + s.h],
      ];
      const data = pts
        .filter((p) => p.length >= 2)
        .map((p) => `${s.x + p[0]},${s.y + p[1]}`)
        .join(" ");
      const lineAttrs: Record<string, string> = {
        stroke,
        "stroke-width": sw,
        fill: "none",
        opacity: String(s.opacity ?? 1),
      };
      if (s.type === "arrow") lineAttrs["marker-end"] = "url(#ob-bone-thumb-arrow)";
      svg.appendChild(
        pts.length === 2
          ? el("line", {
              ...lineAttrs,
              x1: String(s.x + pts[0][0]),
              y1: String(s.y + pts[0][1]),
              x2: String(s.x + pts[1][0]),
              y2: String(s.y + pts[1][1]),
            })
          : el("polyline", { ...lineAttrs, points: data }),
      );
    } else if (s.type === "text" && s.text) {
      const text = el("text", {
        x: String(s.x),
        y: String(s.y + (s.fontSize || 12)),
        fill: stroke,
        "font-size": String(s.fontSize || 12),
        opacity: String(s.opacity ?? 1),
      });
      text.textContent = s.text;
      svg.appendChild(text);
    }
  }
  return svg;
}
