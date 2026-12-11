/**
 * Local, embedded artwork for the two structure-start shapes.
 *
 * These SVGs are shipped inside the plugin bundle (no network, no vault
 * assets): `fish` is the head of a converging fishbone, `origin` is the
 * branching origin of an expanding fishbone. Both are solid BLACK on a
 * transparent background so the diagram name can be printed on top of the
 * filled area in any theme. `anchor` is the point on the artwork that must
 * coincide exactly with the main spine endpoint.
 */
export type HeadingLogoKind = "fish" | "origin";

export interface HeadingLogo {
  kind: HeadingLogoKind;
  name: string;
  dataUri: string;
  fileId: string;
  defaultW: number;
  defaultH: number;
  /** Normalized artwork coordinate (0..1) that glues to the spine. */
  anchor: { x: number; y: number };
  /** Rectangle (fractions of the viewBox) that lies on the filled artwork. */
  label: { x: number; y: number; w: number; h: number };
}

export const MIN_LOGO_SCALE = 0.6;
export const MAX_LOGO_SCALE = 2.5;
export const DEFAULT_LOGO_SCALE = 1;

export function clampLogoScale(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_LOGO_SCALE;
  return Math.max(MIN_LOGO_SCALE, Math.min(MAX_LOGO_SCALE, value));
}

export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Resolve the heading's text area. A user override is clamped so the box stays
 * fully inside the artwork (x/y/w/h in 0..1, never spilling past the viewBox)
 * and never shrinks below a readable minimum.
 */
export function resolveLabelRect(base: LabelRect, override?: LabelRect | null): LabelRect {
  if (!override) return { ...base };
  const num = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  const MIN = 0.12;
  const MAX = 0.92;
  const w = Math.max(MIN, Math.min(MAX - 0.02, num(override.w, base.w)));
  const h = Math.max(MIN, Math.min(MAX - 0.02, num(override.h, base.h)));
  const x = Math.max(0.02, Math.min(1 - w - 0.02, num(override.x, base.x)));
  const y = Math.max(0.02, Math.min(1 - h - 0.02, num(override.y, base.y)));
  return { x, y, w, h };
}

/** Convert a normalized label rectangle to world coordinates inside the heading. */
export function labelRectToWorld(heading: LabelRect, rect: LabelRect): LabelRect {
  return {
    x: heading.x + rect.x * heading.w,
    y: heading.y + rect.y * heading.h,
    w: rect.w * heading.w,
    h: rect.h * heading.h,
  };
}

/** Inverse of `labelRectToWorld` (no clamping — caller clamps via resolveLabelRect). */
export function worldToLabelRect(heading: LabelRect, world: LabelRect): LabelRect {
  return {
    x: heading.w ? (world.x - heading.x) / heading.w : 0,
    y: heading.h ? (world.y - heading.y) / heading.h : 0,
    w: heading.w ? world.w / heading.w : 0,
    h: heading.h ? world.h / heading.h : 0,
  };
}

export type LabelDragMode = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

/**
 * Apply a canvas gesture (normalized dx/dy relative to the artwork size) to a
 * label rectangle and clamp the result inside the artwork. Kept pure so the
 * drag maths can be unit-tested without a DOM.
 */
export function dragLabelRect(
  base: LabelRect,
  origin: LabelRect,
  mode: LabelDragMode,
  dx: number,
  dy: number,
): LabelRect {
  if (mode === "move") {
    return resolveLabelRect(base, { ...origin, x: origin.x + dx, y: origin.y + dy });
  }
  let { x, y, w, h } = origin;
  if (mode.includes("w")) {
    x = origin.x + dx;
    w = origin.w - dx;
  }
  if (mode.includes("e")) w = origin.w + dx;
  if (mode.includes("n")) {
    y = origin.y + dy;
    h = origin.h - dy;
  }
  if (mode.includes("s")) h = origin.h + dy;
  return resolveLabelRect(base, { x, y, w, h });
}

const FISH_SVG_BASE64 =
  "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNDAgMTIwIiB3aWR0aD0iMjQwIiBoZWlnaHQ9IjEyMCI+CiAgPCEtLSBzcGluZSBwb3J0OiB0aGUgbWFpbiBzcGluZSBlbmRzIGV4YWN0bHkgYXQgeD0xMiwgeT02MCAtLT4KICA8bGluZSB4MT0iMTIiIHkxPSI2MCIgeDI9IjcyIiB5Mj0iNjAiIHN0cm9rZT0iIzAwMDAwMCIgc3Ryb2tlLXdpZHRoPSIxMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBzb2xpZCBibGFjayBoZWFkOiB0aGUgZGlhZ3JhbSBuYW1lIHNpdHMgb24gdGhpcyBmaWxsZWQgYXJlYSAtLT4KICA8cGF0aCBkPSJNNjIsMTYKICAgICAgICAgICBDMTM2LDggMjAwLDI4IDIyOCw1NgogICAgICAgICAgIEMyMzIsNTkgMjMyLDYxIDIyOCw2NAogICAgICAgICAgIEMyMDAsOTIgMTM2LDExMiA2MiwxMDQKICAgICAgICAgICBDODYsODAgODYsNDAgNjIsMTYgWiIKICAgICAgICBmaWxsPSIjMDAwMDAwIi8+CiAgPCEtLSB3aGl0ZSBleWUgKyBnaWxsIHNvIHRoZSBkZXRhaWxzIHJlYWQgb24gdGhlIGJsYWNrIGZpbGwgLS0+CiAgPGNpcmNsZSBjeD0iMTk4IiBjeT0iNDgiIHI9IjgiIGZpbGw9IiNmZmZmZmYiLz4KICA8Y2lyY2xlIGN4PSIyMDEiIGN5PSI0OCIgcj0iMy40IiBmaWxsPSIjMDAwMDAwIi8+CiAgPHBhdGggZD0iTTg0LDM2IEM3NSw1MiA3NSw2OCA4NCw4NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43Ii8+Cjwvc3ZnPgo=";

const ORIGIN_SVG_BASE64 =
  "PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNDAgMjAwIiB3aWR0aD0iMjQwIiBoZWlnaHQ9IjIwMCI+CiAgPCEtLSB0d28gY3VydmVkIGJyYW5jaGVzIGNvbnZlcmdpbmcgb24gdGhlIHJpZ2h0IG91dHB1dCBwb3J0IC0tPgogIDxnIHN0cm9rZT0iIzAwMDAwMCIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiIGZpbGw9Im5vbmUiIG9wYWNpdHk9IjAuOSI+CiAgICA8cGF0aCBkPSJNMTQ0LDg0IEMxNzAsODAgMTg4LDg4IDIwNCwxMDAiLz4KICAgIDxwYXRoIGQ9Ik0xNDQsMTE2IEMxNzAsMTIwIDE4OCwxMTIgMjA0LDEwMCIvPgogIDwvZz4KICA8IS0tIHRoaW4gZGVjb3JhdGl2ZSByaW5ncyAtLT4KICA8Y2lyY2xlIGN4PSIxMDAiIGN5PSIxMDAiIHI9IjcyIiBmaWxsPSJub25lIiBzdHJva2U9IiMwMDAwMDAiIHN0cm9rZS13aWR0aD0iMyIgb3BhY2l0eT0iMC4zNSIvPgogIDxjaXJjbGUgY3g9IjEwMCIgY3k9IjEwMCIgcj0iNjQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzAwMDAwMCIgc3Ryb2tlLXdpZHRoPSIzIiBvcGFjaXR5PSIwLjYiLz4KICA8IS0tIHNvbGlkIGJsYWNrIGNvcmU6IHRoZSBkaWFncmFtIG5hbWUgc2l0cyBvbiB0aGlzIGZpbGxlZCBhcmVhIC0tPgogIDxjaXJjbGUgY3g9IjEwMCIgY3k9IjEwMCIgcj0iNjAiIGZpbGw9IiMwMDAwMDAiLz4KICA8IS0tIHJpZ2h0IG91dHB1dCBwb3J0IGdsdWVkIHRvIHRoZSBtYWluIHNwaW5lIC0tPgogIDxjaXJjbGUgY3g9IjIwNCIgY3k9IjEwMCIgcj0iMTAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzAwMDAwMCIgc3Ryb2tlLXdpZHRoPSI2Ii8+CiAgPGNpcmNsZSBjeD0iMjA0IiBjeT0iMTAwIiByPSIzLjUiIGZpbGw9IiMwMDAwMDAiLz4KPC9zdmc+";

function dataUri(base64: string): string {
  return `data:image/svg+xml;base64,${base64}`;
}

export const HEADING_LOGOS: Record<HeadingLogoKind, HeadingLogo> = {
  // Converging bones run into the fish head from the left. Anchor at the
  // start of the head's built-in connector (x=12, y=60 in a 240x120 viewBox).
  // The label region is centred on the solid body, clear of the eye/gill.
  fish: {
    kind: "fish",
    name: "fish-head-logo.svg",
    dataUri: dataUri(FISH_SVG_BASE64),
    fileId: "ob-bone-fish-head-logo",
    defaultW: 240,
    defaultH: 120,
    anchor: { x: 12 / 240, y: 60 / 120 },
    label: { x: 0.40, y: 0.26, w: 0.38, h: 0.46 },
  },
  // Expanding bones grow out of the origin to the right. Anchor at its
  // right-hand output port (x=204, y=100 in a 240x200 viewBox). The label
  // region is centred on the solid black core (radius 60 around 100,100).
  origin: {
    kind: "origin",
    name: "origin-logo.svg",
    dataUri: dataUri(ORIGIN_SVG_BASE64),
    fileId: "ob-bone-origin-logo",
    defaultW: 240,
    defaultH: 200,
    anchor: { x: 204 / 240, y: 100 / 200 },
    label: { x: 0.22, y: 0.34, w: 0.42, h: 0.32 },
  },
};

export function headingLogoFor(shape: "expand" | "converge"): HeadingLogo {
  return shape === "converge" ? HEADING_LOGOS.fish : HEADING_LOGOS.origin;
}

/** Find a built-in logo by its stable file id (used by image shapes). */
export function logoByFileId(id?: string): HeadingLogo | undefined {
  if (!id) return undefined;
  for (const kind of Object.keys(HEADING_LOGOS) as HeadingLogoKind[]) {
    if (HEADING_LOGOS[kind].fileId === id) return HEADING_LOGOS[kind];
  }
  return undefined;
}

/**
 * The two built-in logos as insertable library items, so they can be stamped
 * anywhere on the canvas just like any other library asset. Image shapes only
 * store the stable `imageId`; the SVG bytes stay embedded in this bundle.
 */
export function logoLibrarySpecs(): Array<{
  name: string;
  elements: Array<{
    type: "image";
    x: number;
    y: number;
    w: number;
    h: number;
    imageId: string;
  }>;
}> {
  return [
    {
      name: "鱼头 LOGO（汇聚型）",
      elements: [
        {
          type: "image",
          x: 0,
          y: 0,
          w: HEADING_LOGOS.fish.defaultW,
          h: HEADING_LOGOS.fish.defaultH,
          imageId: HEADING_LOGOS.fish.fileId,
        },
      ],
    },
    {
      name: "起点 LOGO（推演型）",
      elements: [
        {
          type: "image",
          x: 0,
          y: 0,
          w: HEADING_LOGOS.origin.defaultW,
          h: HEADING_LOGOS.origin.defaultH,
          imageId: HEADING_LOGOS.origin.fileId,
        },
      ],
    },
  ];
}
