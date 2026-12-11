import { readFileSync, writeFileSync } from "node:fs";
import type { FishboneData } from "../src/model/types";
import { normalizeLayout } from "../src/model/types";
import { LayoutEngine } from "../src/render/LayoutEngine";
import { HEADING_LOGOS } from "../src/render/Logos";

// Preview is a local-only dev tool. Accept the source diagram via the first
// CLI argument or the FISHBONE_PREVIEW_FILE env var; never embed a machine-
// specific absolute path in the repository.
const path = process.argv[2] ?? process.env.FISHBONE_PREVIEW_FILE;
if (!path) {
  console.error(
    "Usage: preview <path-to-fishidone.md>  (or set FISHBONE_PREVIEW_FILE)",
  );
  process.exit(1);
}
const content = readFileSync(path, "utf8");
const start = content.indexOf("<!-- AUTO-FISHBONE:META");
const end = content.indexOf("-->", start);
const data = (JSON.parse(content.slice(start + 23, end).trim()) as { data: FishboneData }).data;
normalizeLayout(data);
const model = new LayoutEngine().compute(data);

const cards = model.nodes.filter((n) => n.kind === "item" || n.kind === "title");
let overlaps = 0;
for (let i = 0; i < cards.length; i += 1) {
  for (let j = i + 1; j < cards.length; j += 1) {
    const a = cards[i];
    const b = cards[j];
    if (a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y) overlaps += 1;
  }
}
const outside = cards.filter(
  (n) => n.x < 0 || n.y < 0 || n.x + n.w > model.width || n.y + n.h > model.height,
).length;

let boneErrors = 0;
const boneLines = model.lines.filter((l) => l.id.startsWith("line:bone:"));
const spineLine = model.lines.find((l) => l.id === "line:spine");
for (const line of boneLines) {
  const title = model.nodes.find((n) => n.id === line.to);
  if (!title || !spineLine) {
    boneErrors += 1;
    continue;
  }
  const okX = Math.abs(line.x2 - (title.x + title.w / 2)) < 0.01;
  const okY =
    Math.abs(line.y2 - (title.attach === "top" ? title.y : title.y + title.h)) < 0.01;
  const t = line.startBinding?.nodeId === "line:spine" ? line.startBinding!.t! : NaN;
  const okRoot =
    Number.isFinite(t) &&
    Math.abs(line.x1 - (spineLine.x1 + (spineLine.x2 - spineLine.x1) * t)) < 0.01 &&
    Math.abs(line.y1 - (spineLine.y1 + (spineLine.y2 - spineLine.y1) * t)) < 0.01;
  if (!okX || !okY || !okRoot) boneErrors += 1;
}
const headLine = model.lines.find((l) => l.id === "line:head");
const headingNode = model.nodes.find((n) => n.id === "heading");
// The mirrored spine line swaps its x1/x2 so the arrow keeps pointing at the
// head; compare against the `spine:start` anchor instead of a fixed endpoint.
const spineStartNode = model.nodes.find((n) => n.id === "spine:start");
const portX = headingNode && headLine?.startBinding?.at
  ? headingNode.x + headingNode.w * headLine.startBinding.at.x
  : NaN;
const portY = headingNode && headLine?.startBinding?.at
  ? headingNode.y + headingNode.h * headLine.startBinding.at.y
  : NaN;
const headErrors =
  !headLine ||
  !headingNode ||
  !spineStartNode ||
  !Number.isFinite(portX) ||
  !Number.isFinite(portY) ||
  Math.abs(headLine.x1 - portX) > 0.01 ||
  Math.abs(headLine.y1 - portY) > 0.01 ||
  Math.abs(headLine.x2 - spineStartNode.x) > 0.01 ||
  Math.abs(headLine.y2 - spineStartNode.y) > 0.01
    ? 1
    : 0;
const evolutionArrows = model.lines.filter((l) => l.style.kind === "evolution").length;
const timeOrderOk = boneLines
  .map((line) => ({ index: Number(line.id.split(":")[2]), x: line.x1 }))
  .sort((a, b) => a.index - b.index)
  .every((entry, index, sorted) => index === 0 || sorted[index - 1].x < entry.x);

const custom = data.layout?.customElements ?? [];
const boundCustom = custom.filter((el) => el.startBinding || el.endBinding).length;

console.log({
  shape: data.meta.shape,
  logoScale: data.meta.logoScale ?? 1,
  layoutVersion: data.layout?.layoutVersion,
  bones: boneLines.length,
  cards: cards.length,
  filterCards: model.nodes.filter((n) => n.kind === "title").length,
  overlaps,
  outside,
  boneErrors,
  headErrors,
  timeOrderOk,
  evolutionArrows,
  customElements: custom.length,
  boundCustom,
  canvas: `${model.width}x${model.height}`,
});

const esc = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const attr = (value: string) => esc(value).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const lineSvg = model.lines
  .map((line) => {
    const dash = "dash" in line.style ? ` stroke-dasharray="${line.style.dash}"` : "";
    const arrow = "arrow" in line.style && line.style.arrow ? ' marker-end="url(#a)"' : "";
    return `<path d="M ${line.x1} ${line.y1} L ${line.x2} ${line.y2}" fill="none" stroke="${line.style.color}" stroke-width="${line.style.width}"${dash}${arrow} />`;
  })
  .join("");
const cardHtml = model.nodes
  .filter((n) => n.kind !== "anchor" && n.kind !== "timeline")
  .map((node) => {
    if (node.kind === "heading" && model.headingLogo) {
      const logo = HEADING_LOGOS[model.headingLogo];
      const label = {
        x: node.x + logo.label.x * node.w,
        y: node.y + logo.label.y * node.h,
        w: logo.label.w * node.w,
        h: logo.label.h * node.h,
      };
      const labelStyle = [
        `left:${label.x - node.x}px`,
        `top:${label.y - node.y}px`,
        `width:${label.w}px`,
        `height:${label.h}px`,
        `--c:${attr(node.cardStyle?.text ?? node.theme?.text ?? "#ffffff")}`,
        `--f:${attr(node.cardStyle?.fontFamily ?? "inherit")}`,
        `--s:${node.cardStyle?.fontSize ?? 16}px`,
      ].join(";");
      return `<div class="head art" style="left:${node.x}px;top:${node.y}px;width:${node.w}px;height:${node.h}px"><img src="${logo.dataUri}" alt=""/><div class="label" style="${labelStyle}"><div class="t">${esc(node.label)}</div><div class="sub">${esc(node.summary ?? "")}</div></div></div>`;
    }
    const cls =
      node.kind === "heading"
        ? "head"
        : node.kind === "title"
          ? "card filter"
          : "card item";
    const accent = node.theme?.border ?? "#4c6ef5";
    const bg = node.theme?.bg ?? "#ffffff";
    const badge = node.kind === "title" ? '<div class="badge">筛选条件</div>' : "";
    const title = node.kind === "item"
      ? esc(node.summary ? `${node.label} - ${node.summary}` : node.label)
      : esc(node.label);
    const link =
      node.kind === "item" && node.sourceNoteId
        ? `<div class="link">${esc(node.sourceNoteId.replace(/\.md$/i, ""))}</div>`
        : "";
    const sub =
      node.kind === "item" ? "" : `<div class="sub">${esc(node.summary ?? "")}</div>`;
    return `<div class="${cls}" style="left:${node.x}px;top:${node.y}px;width:${node.w}px;height:${node.h}px;--a:${accent};--bg:${bg}">${badge}<div class="t">${title}</div>${sub}${link}</div>`;
  })
  .join("");

const customSvg = (data.layout?.customElements ?? [])
  .map((el) => {
    const stroke = el.color ?? "#1e1e1e";
    const fill = el.fill ?? "transparent";
    if (el.type === "text") {
      return `<text x="${el.x}" y="${el.y + 18}" fill="${stroke}" font-size="16">${esc(el.text ?? "")}</text>`;
    }
    if (el.type === "arrow" || el.type === "line") {
      const p0 = [el.x + (el.points?.[0]?.[0] ?? 0), el.y + (el.points?.[0]?.[1] ?? 0)];
      const last = el.points?.[el.points.length - 1] ?? [el.w, el.h];
      const p1 = [el.x + last[0], el.y + last[1]];
      const arrow = el.type === "arrow" ? ' marker-end="url(#a)"' : "";
      return `<line x1="${p0[0]}" y1="${p0[1]}" x2="${p1[0]}" y2="${p1[1]}" stroke="${stroke}" stroke-width="2"${arrow} />`;
    }
    const shape =
      el.type === "ellipse"
        ? `<ellipse cx="${el.x + el.w / 2}" cy="${el.y + el.h / 2}" rx="${el.w / 2}" ry="${el.h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
        : el.type === "diamond"
          ? `<polygon points="${el.x + el.w / 2},${el.y} ${el.x + el.w},${el.y + el.h / 2} ${el.x + el.w / 2},${el.y + el.h} ${el.x},${el.y + el.h / 2}" fill="${fill}" stroke="${stroke}" stroke-width="2" />`
          : `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="2" />`;
    const caption = el.text
      ? `<text x="${el.x + 10}" y="${el.y + 20}" fill="${stroke}" font-size="14">${esc(el.text)}</text>`
      : "";
    return shape + caption;
  })
  .join("");

const html = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>Auto-Fishbone 预览</title>
<style>
  body { margin:0; background:#0f1115; color:#e7e9ee; font-family:-apple-system,"Segoe UI",sans-serif; }
  .wrap { padding:20px; }
  h1 { font-size:16px; margin:0 0 6px; }
  p.hint { font-size:12px; color:#9aa4b2; margin:0 0 16px; }
  .stage { position:relative; overflow:auto; border:1px solid #2a2f3a; border-radius:12px; background:#fff; }
  .canvas { position:relative; }
  svg { position:absolute; inset:0; }
  .card, .head { position:absolute; box-sizing:border-box; border-radius:8px; padding:8px 10px;
    background:var(--bg); border:1px solid var(--a); box-shadow:0 3px 10px rgba(0,0,0,.08); overflow:hidden; }
  .card .t { font-size:12.5px; font-weight:600; line-height:1.4; color:#1f2430; }
  .card .link { margin-top:5px; font-size:10.5px; color:#3b5bdb; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .card.filter { border-width:2px; padding-top:15px; box-shadow:0 0 0 2px color-mix(in srgb, var(--a) 26%, transparent),0 8px 20px rgba(0,0,0,.16); }
  .card.filter .t { font-size:13.5px; font-weight:700; color:#1f2430; }
  .card.filter .sub { font-size:10.5px; color:#3d4657; margin-top:3px; line-height:1.4; max-height:42px; overflow:hidden; }
  .badge { position:absolute; top:-9px; left:10px; padding:1px 7px; border-radius:8px; font-size:9px;
    font-weight:600; letter-spacing:.06em; line-height:14px; color:#fff; background:var(--a); box-shadow:0 2px 6px rgba(0,0,0,.18); }
  .head { border-radius:30px; display:flex; flex-direction:column; justify-content:center; text-align:center;
    background:#1f2430; color:#fff; border-color:#1f2430; box-shadow:0 6px 20px rgba(0,0,0,.28); }
  .head .t { font-size:17px; font-weight:700; }
  .head .sub { font-size:10px; opacity:.88; margin-top:4px; }
  .head.art { padding:0; border:0; border-radius:0; background:transparent; box-shadow:none; color:#fff; }
  .head.art img { position:absolute; inset:0; width:100%; height:100%; }
  .head.art .label { position:absolute; display:flex; flex-direction:column; align-items:center; justify-content:center;
    text-align:center; color:var(--c,#fff); font-family:var(--f,inherit);
    text-shadow:0 1px 3px rgba(15,23,42,.85); background:transparent; }
  .head.art .t { font-size:var(--s,16px); font-weight:700; }
  .head.art .sub { font-size:calc(var(--s,16px) * 0.62); margin-top:2px; }
</style></head>
<body><div class="wrap">
<h1>Auto-Fishbone · 鱼头/主骨/大刺结构性连接 · 无虚线箭头</h1>
<p class="hint">${esc(data.meta.topic)} · ${boneLines.length} 根大骨 · ${cards.length} 张卡片 · 重叠 ${overlaps} · 越界 ${outside} · 连接错误 ${boneErrors + headErrors} · 虚线箭头 ${evolutionArrows} · 画布 ${model.width}×${model.height}</p>
<div class="stage"><div class="canvas" style="width:${model.width}px;height:${model.height}px">
<svg width="${model.width}" height="${model.height}" viewBox="0 0 ${model.width} ${model.height}">
<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M 0 0 L 10 5 L 0 10 z" fill="#e67e22"/></marker></defs>
${lineSvg}
${customSvg}
</svg>
${cardHtml}
</div></div></div></body></html>`;

writeFileSync(".workbuddy/preview-fishbone.html", html, "utf8");
console.log("preview written", html.length);
