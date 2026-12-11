/** Deterministic hand-drawn path helpers — no dependency on rough.js. */

function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A slightly wobbly two-pass line, close to Excalidraw's roughness: 1. */
export function sketchLine(x1: number, y1: number, x2: number, y2: number, id: string, roughness = 1): string {
  const rand = mulberry(hash(id));
  const amp = 1.2 * roughness;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const wobble = (t: number) => (rand() - 0.5) * amp;
  const mx = x1 + dx * 0.5;
  const my = y1 + dy * 0.5;
  return [
    `M ${x1 + wobble(0)} ${y1 + wobble(0)}`,
    `Q ${mx + wobble(0.5)} ${my + wobble(0.5)} ${x2 + wobble(1)} ${y2 + wobble(1)}`,
  ].join(" ");
}

/** Hand-drawn rectangle outline, returned as an SVG path string. */
export function sketchRect(x: number, y: number, w: number, h: number, id: string): string {
  const r = Math.min(10, w / 6, h / 6);
  const rand = mulberry(hash(id));
  const a = () => (rand() - 0.5) * 1.6;
  return [
    `M ${x + r + a()} ${y + a()}`,
    `L ${x + w - r + a()} ${y + a()}`,
    `Q ${x + w + a()} ${y + a()} ${x + w + a()} ${y + r + a()}`,
    `L ${x + w + a()} ${y + h - r + a()}`,
    `Q ${x + w + a()} ${y + h + a()} ${x + w - r + a()} ${y + h + a()}`,
    `L ${x + r + a()} ${y + h + a()}`,
    `Q ${x + a()} ${y + h + a()} ${x + a()} ${y + h - r + a()}`,
    `L ${x + a()} ${y + r + a()}`,
    `Q ${x + a()} ${y + a()} ${x + r + a()} ${y + a()}`,
    "Z",
  ].join(" ");
}

/** Hand-drawn ellipse, approximated with two cubic segments. */
export function sketchEllipse(x: number, y: number, w: number, h: number, id: string): string {
  const rand = mulberry(hash(id));
  const a = () => (rand() - 0.5) * 1.6;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const rx = w / 2;
  const ry = h / 2;
  const k = 0.5523;
  return [
    `M ${cx + rx + a()} ${cy + a()}`,
    `C ${cx + rx + a()} ${cy + ry * k + a()}, ${cx + rx * k + a()} ${cy + ry + a()}, ${cx + a()} ${cy + ry + a()}`,
    `C ${cx - rx * k + a()} ${cy + ry + a()}, ${cx - rx + a()} ${cy + ry * k + a()}, ${cx - rx + a()} ${cy + a()}`,
    `C ${cx - rx + a()} ${cy - ry * k + a()}, ${cx - rx * k + a()} ${cy - ry + a()}, ${cx + a()} ${cy - ry + a()}`,
    `C ${cx + rx * k + a()} ${cy - ry + a()}, ${cx + rx + a()} ${cy - ry * k + a()}, ${cx + rx + a()} ${cy + a()}`,
    "Z",
  ].join(" ");
}
