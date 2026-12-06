/**
 * What the place map is made of: colours for light and dark (checked for contrast in the tests),
 * the canvas, a view that fits the areas, and the SVG shell with its title, description, scale bar and attribution.
 * Pure and deterministic.
 */
import { escape, labelSpot, n, polygons, roundLength, STYLE } from "../render.ts";
import { clipPolygons, colour, pathOf, ringBox, thin, type Polygon, type Rect } from "./geometry.ts";
import { PALETTE } from "../theme.ts";
import type { Bounds } from "../wards.ts";
import type { AltInput, Area, Outline } from "./model.ts";

export type Scheme = "light" | "dark" | "auto";
export type Options = Readonly<{ scheme?: Scheme; embedded?: boolean }>;
export type Position = readonly [number, number];

export const SIZE = 800;

// --- colour ---

type Palette = Readonly<{
  bg: string; ink: string; muted: string; ground: string; line: string;
}>;

export const COLOURS: Readonly<Record<"light" | "dark", Palette>> = {
  light: {
    bg: PALETTE.clouds.hex, ink: PALETTE.earth.hex, muted: PALETTE.muted.hex, ground: PALETTE.skies.hex, line: "#5f8588",
  },
  dark: {
    bg: PALETTE.darkClouds.hex, ink: PALETTE.clouds.hex, muted: PALETTE.mutedDark.hex, ground: colour(0.4, 0.045, 205).hex, line: "#7ea9ae",
  },
};

/** WCAG relative luminance and contrast ratio of two sRGB hex colours. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function rules(scheme: "light" | "dark"): string {
  const c = COLOURS[scheme];
  return [
    [".bg", `fill:${c.bg}`], [".k", `fill:${c.ink}`], [".m", `fill:${c.muted}`], 
    [".ln", `stroke:${c.line}`], [".ink", `stroke:${c.ink}`], [".rule", `stroke:${c.ink}`], [".t", `fill:${c.ink};stroke:${c.bg}`],
    [".gd", `fill:${c.ground};stroke:${c.bg}`], [".cx", `stroke:${c.line}`], [".sg", `stroke:${c.line}`],
  ].map(([selector, declaration]) => `${selector}{${declaration}}`).join("");
}

const stylesheet = (scheme: Scheme) => (scheme === "auto" ? `${rules("light")}@media (prefers-color-scheme: dark){${rules("dark")}}` : rules(scheme));

// --- layout of the canvas ---

export type Layout = Readonly<{ frame: Rect; noteY: number; legendY: number; barY: number }>;

/** `reserve` px are taken from the bottom of the map, for a key. */
export const layoutOf = (embedded: boolean, reserve = 0): Layout => {
  const bottom = (embedded ? 668 : 640) - reserve;
  return { frame: { left: 24, right: 776, top: embedded ? 24 : 92, bottom }, noteY: bottom + 20, legendY: (embedded ? 668 : 640) + 62, barY: embedded ? 782 : 744 };
};

export type View = Readonly<{ x: (e: number) => number; y: (n: number) => number; scale: number; frame: Rect; visible: Bounds }>;

/** The scale and offsets that fit `extent` in the frame, centred. `visible` is the whole canvas in metres. */
export function makeView(extent: Bounds, frame: Rect, canvas = SIZE): View {
  const spanE = Math.max(extent.maxE - extent.minE, 200), spanN = Math.max(extent.maxN - extent.minN, 200);
  const scale = Math.min((frame.right - frame.left) / spanE, (frame.bottom - frame.top) / spanN);
  const offsetX = frame.left + ((frame.right - frame.left) - spanE * scale) / 2;
  const offsetY = frame.top + ((frame.bottom - frame.top) - spanN * scale) / 2;
  const minE = (extent.minE + extent.maxE) / 2 - spanE / 2, maxN = (extent.minN + extent.maxN) / 2 + spanN / 2;
  return {
    x: (e) => offsetX + (e - minE) * scale, y: (nn) => offsetY + (maxN - nn) * scale, scale, frame,
    visible: { minE: minE - offsetX / scale, maxE: minE + (canvas - offsetX) / scale, minN: maxN - (canvas - offsetY) / scale, maxN: maxN + offsetY / scale },
  };
}

// --- the extent ---

const boxOf = (outline: Outline): Bounds => {
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
  for (const polygon of polygons(outline)) for (const [e, nn] of polygon[0]!) { minE = Math.min(minE, e!); maxE = Math.max(maxE, e!); minN = Math.min(minN, nn!); maxN = Math.max(maxN, nn!); }
  return { minE, minN, maxE, maxN };
};

/** The bounds of all the areas. */
export function extentOf(input: AltInput): Bounds {
  const boxes = input.ground.map((g) => boxOf(g.outline));
  return { minE: Math.min(...boxes.map((b) => b.minE)), maxE: Math.max(...boxes.map((b) => b.maxE)), minN: Math.min(...boxes.map((b) => b.minN)), maxN: Math.max(...boxes.map((b) => b.maxN)) };
}

// --- drawing shapes ---

export const project = (outline: Outline, view: View): readonly Polygon[] =>
  polygons(outline).map((polygon) => polygon.map((ring) => ring.map(([e, nn]): Position => [view.x(e!), view.y(nn!)])));

export const pad = (frame: Rect, by: number): Rect => ({ left: frame.left - by, right: frame.right + by, top: frame.top - by, bottom: frame.bottom + by });

/** A path of the outlines in px, cut to the frame (plus a margin the clip hides), thinned to the pixel. */
export const pathIn = (polys: readonly Polygon[], frame: Rect, step = 1.2): string => pathOf(clipPolygons(polys, pad(frame, 30)), step);

export function polygonBox(polys: readonly Polygon[]): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const polygon of polys) for (const [x, y] of polygon[0]!) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  return { left, top, right, bottom };
}
export const area = (r: Rect) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);

export { thin };

/** A link around markup. */
export const link = (href: string, name: string, inner: string) => `<a href="${escape(href)}" aria-label="${escape(name)}">${inner}</a>`;

/** A ground area as a quiet link: the boundary, with the name as a tooltip. */
export const countText = (count: number | undefined, unit: string | undefined) => (count === undefined || unit === undefined ? "" : ` — ${count.toLocaleString("en-GB")} ${count === 1 ? unit.replace(/s$/, "") : unit}`);


export type Taken = Rect[];

// --- the page around the map ---

export type Parts = Readonly<{
  layout: Layout;
  /** Pixels per metre, for the scale bar. */
  scale: number;
  /** Drawn under the frame clip: the map itself. */
  map: string;
  /** Drawn outside the clip, in the whole canvas (small multiples do their own). */
  after?: string;
  defs?: string;
  note?: string;
  legend?: string;
  /** Skip the frame clip (small multiples clip their own panels). */
  unclipped?: boolean;
}>;

export const textAt = (cls: string, x: number, y: number, size: number, text: string, extra = "") => `<text class="${cls}" x="${n(x)}" y="${n(y)}" font-size="${size}" ${extra}>${escape(text)}</text>`;

/** Wrap long text over lines of at most `max` px at `size`. */
export function wrap(text: string, max: number, size = 12): readonly string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (line !== "" && next.length * size * 0.55 > max) { lines.push(line); line = word; } else line = next;
  }
  return line === "" ? lines : [...lines, line];
}

export function shell(input: AltInput, { scheme = "auto", embedded = false }: Options, parts: Parts): string {
  const { layout: { frame, noteY, barY }, scale } = parts;
  const bar = roundLength((frame.right - frame.left) / scale / 5);
  const barLabel = bar >= 1000 ? `${bar / 1000} km` : `${bar} m`;
  const noteLines = parts.note === undefined || parts.note === "" ? [] : wrap(parts.note, frame.right - frame.left, 12);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-labelledby="mt" aria-describedby="md" font-family="${STYLE.font}">`,
    `<title id="mt">${escape(input.name)}</title><desc id="md">${escape(input.description)}${parts.note === undefined || parts.note === "" ? "" : ` ${escape(parts.note)}`}</desc>`,
    `<style>${stylesheet(scheme)}</style>`,
    `<defs><clipPath id="mf"><rect x="${frame.left}" y="${frame.top}" width="${frame.right - frame.left}" height="${frame.bottom - frame.top}"/></clipPath>${parts.defs ?? ""}</defs>`,
    `<rect class="bg" width="${SIZE}" height="${SIZE}"/>`,
    ...(embedded ? [] : [
      textAt("k", 24, 38, 22, input.title, 'font-weight="700"'),
      textAt("m", 24, 58, 13, input.context),
      textAt("m", 24, 75, 12, input.vintage),
    ]),
    parts.unclipped === true ? parts.map : `<g clip-path="url(#mf)">${parts.map}</g>`,
    ...(parts.after === undefined ? [] : [parts.after]),
    ...noteLines.map((line, i) => textAt("m", frame.left, noteY + i * 15, 12, line)),
    ...(parts.legend === undefined ? [] : [parts.legend]),
    `<path class="rule" d="M${frame.left} ${barY}h${n(bar * scale)}" stroke-width="2"/>`,
    textAt("k", frame.left, barY + 16, 11, barLabel),
    ...(embedded ? [] : input.attribution.map((line, i) => textAt("m", SIZE - 24, barY - 2 + i * 13, 10, line, 'text-anchor="end"'))),
    `</svg>`,
    "",
  ].join("\n");
}

// --- the ground: boundaries as links, and the faint surroundings ---

/** Hairline outlines of the surroundings: only a hint, never a link, no names. */
export function surroundingsMarkup(areas: readonly Area[], view: View): string {
  if (areas.length === 0) return "";
  const d = pathIn(areas.flatMap((a) => project(a.outline, view)), view.frame, 2.5);
  return `<path class="cx" d="${d}" fill="none" stroke-width="0.8" stroke-opacity="0.45"/>`;
}

/** The best place for a name or number inside an area, from the part of it that is on the map; `undefined` if it is not in view. */
export function spotOf(polys: readonly Polygon[], frame: Rect): Readonly<{ x: number; y: number; width: number }> | undefined {
  const shown = clipPolygons(polys, frame);
  if (shown.length === 0) return undefined;
  const widest = shown.reduce((a, b) => (area(ringBox(b[0]!)) > area(ringBox(a[0]!)) ? b : a));
  const box = ringBox(widest[0]!);
  if (box.right - box.left < 6 || box.bottom - box.top < 6) return undefined;
  const thinned = thin(widest, 3);
  if (thinned.length === 0) return undefined;
  return labelSpot({ type: "Polygon", coordinates: thinned.map((r) => r.map((q) => [...q])) as never });
}
