/**
 * What the place map is made of: the colour variables (`../map-style.ts`, checked for contrast in the tests),
 * the canvas, a view that fits the areas, and the SVG shell with its title, description, scale bar and attribution.
 * Pure and deterministic.
 */
import { escape, labelSpot, n, polygons, roundLength, STYLE } from "../render.ts";
import { mapStyle } from "../map-style.ts";
import { clipPolygons, pathOf, ringBox, thin, type Polygon, type Rect } from "./draw.ts";
import type { Bounds } from "../wards.ts";
import type { AltInput, Outline } from "./model.ts";
import type { Sprites } from "./sprites.ts";

export type Scheme = "light" | "dark" | "auto";
/** `sprites`: draw each shape as a `<use>` of a shared sprite (`sprites.ts`), with no style of its own: the page defines the rules. */
export type Options = Readonly<{ scheme?: Scheme; embedded?: boolean; sprites?: Sprites }>;
export type Position = readonly [number, number];

export const SIZE = 800;

// --- colour: the variables of `../map-style.ts`; the classes used here are defined there ---

/** WCAG relative luminance and contrast ratio of two sRGB hex colours. */
export function contrast(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// --- layout of the canvas ---

/**
 * `frame` is where names go and the shape is fitted; `clip` is where geometry is drawn: the whole width (it bleeds off the
 * left and right edges) between the title band above and the scale bar, notes and attribution band below, which it never enters.
 */
export type Layout = Readonly<{ frame: Rect; clip: Rect; noteY: number; legendY: number; barY: number }>;

/** `reserve` px are taken from the bottom of the map, for a key. */
export const layoutOf = (embedded: boolean, reserve = 0): Layout => {
  const bottom = (embedded ? 668 : 640) - reserve;
  return {
    frame: { left: 24, right: 776, top: embedded ? 24 : 92, bottom },
    clip: { left: 0, right: SIZE, top: 0, bottom: SIZE },
    noteY: bottom + 20,
    legendY: (embedded ? 668 : 640) + 62,
    barY: embedded ? 782 : 744,
  };
};

export type View = Readonly<{ x: (e: number) => number; y: (n: number) => number; scale: number; frame: Rect; visible: Bounds }>;

/** The scale and offsets that fit `extent` in the frame, centred. `visible` is the whole canvas in metres. */
export function makeView(extent: Bounds, frame: Rect, clip: Rect = { left: 0, top: 0, right: SIZE, bottom: SIZE }): View {
  const spanE = Math.max(extent.maxE - extent.minE, 200),
    spanN = Math.max(extent.maxN - extent.minN, 200);
  const scale = Math.min((frame.right - frame.left) / spanE, (frame.bottom - frame.top) / spanN);
  const offsetX = frame.left + (frame.right - frame.left - spanE * scale) / 2;
  const offsetY = frame.top + (frame.bottom - frame.top - spanN * scale) / 2;
  const minE = (extent.minE + extent.maxE) / 2 - spanE / 2,
    maxN = (extent.minN + extent.maxN) / 2 + spanN / 2;
  return {
    x: (e) => offsetX + (e - minE) * scale,
    y: (nn) => offsetY + (maxN - nn) * scale,
    scale,
    frame,
    visible: { minE: minE + (clip.left - offsetX) / scale, maxE: minE + (clip.right - offsetX) / scale, minN: maxN - (clip.bottom - offsetY) / scale, maxN: maxN + (offsetY - clip.top) / scale },
  };
}

// --- the extent ---

const boxOf = (outline: Outline): Bounds => {
  let minE = Infinity,
    minN = Infinity,
    maxE = -Infinity,
    maxN = -Infinity;
  for (const polygon of polygons(outline))
    for (const [e, nn] of polygon[0]!) {
      minE = Math.min(minE, e!);
      maxE = Math.max(maxE, e!);
      minN = Math.min(minN, nn!);
      maxN = Math.max(maxN, nn!);
    }
  return { minE, minN, maxE, maxN };
};

/** The bounds of the selected place, its children, what it asks to be framed with and its marker (not the siblings or the parent, which are context). */
export function extentOf(input: AltInput): Bounds {
  const boxes = [...(input.selected === undefined ? [] : [input.selected]), ...input.ground, ...(input.near ?? [])].map((g) => boxOf(g.outline));
  if (input.marker !== undefined) {
    const [e, nn] = input.marker.position;
    boxes.push({ minE: e, maxE: e, minN: nn, maxN: nn });
  }
  return { minE: Math.min(...boxes.map((b) => b.minE)), maxE: Math.max(...boxes.map((b) => b.maxE)), minN: Math.min(...boxes.map((b) => b.minN)), maxN: Math.max(...boxes.map((b) => b.maxN)) };
}

// --- drawing shapes ---

export const project = (outline: Outline, view: View): readonly Polygon[] => polygons(outline).map((polygon) => polygon.map((ring) => ring.map(([e, nn]): Position => [view.x(e!), view.y(nn!)])));

export const pad = (frame: Rect, by: number): Rect => ({ left: frame.left - by, right: frame.right + by, top: frame.top - by, bottom: frame.bottom + by });

/** The whole canvas, for cutting geometry far from view (the band `Layout.clip` hides the cut). */
export const CANVAS: Rect = { left: 0, top: 0, right: SIZE, bottom: SIZE };

/** A path of the outlines in px, cut to the canvas plus a margin (the clip of the map hides where it was cut), thinned to the pixel. */
export const pathIn = (polys: readonly Polygon[], step = 1.2): string => pathOf(clipPolygons(polys, pad(CANVAS, 30)), step);

export function polygonBox(polys: readonly Polygon[]): Rect {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const polygon of polys)
    for (const [x, y] of polygon[0]!) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  return { left, top, right, bottom };
}
export const area = (r: Rect) => Math.max(0, r.right - r.left) * Math.max(0, r.bottom - r.top);

export { thin };

/** A link around markup. */
export const link = (href: string, name: string, inner: string, id?: string) => `<a${id === undefined ? "" : ` id="${id}"`} href="${escape(href)}" aria-label="${escape(name)}">${inner}</a>`;

/** A ground area as a quiet link: the boundary, with the name as a tooltip. */
export const countText = (count: number | undefined, unit: string | undefined) =>
  count === undefined || unit === undefined ? "" : ` — ${count.toLocaleString("en-GB")} ${count === 1 ? unit.replace(/s$/, "") : unit}`;

export type Taken = Rect[];

// --- the page around the map ---

export type Parts = Readonly<{
  layout: Layout;
  /** Pixels per metre, for the scale bar. */
  scale: number;
  /** The map itself, drawn to the edges of the canvas. */
  map: string;
  /** Drawn outside the clip, in the whole canvas (small multiples do their own). */
  after?: string;
  note?: string;
  legend?: string;
}>;

export const textAt = (cls: string, x: number, y: number, size: number, text: string, extra = "") => `<text class="${cls}" x="${n(x)}" y="${n(y)}" font-size="${size}" ${extra}>${escape(text)}</text>`;

/** Wrap long text over lines of at most `max` px at `size`. */
export function wrap(text: string, max: number, size = 12): readonly string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line === "" ? word : `${line} ${word}`;
    if (line !== "" && next.length * size * 0.55 > max) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  return line === "" ? lines : [...lines, line];
}

export function shell(input: AltInput, { scheme = "auto", embedded = false, sprites }: Options, parts: Parts): string {
  const {
    layout: { frame, clip, noteY, barY },
    scale,
  } = parts;
  const bar = roundLength((frame.right - frame.left) / scale / 5);
  const barLabel = bar >= 1000 ? `${bar / 1000} km` : `${bar} m`;
  const noteLines = parts.note === undefined || parts.note === "" ? [] : wrap(parts.note, frame.right - frame.left, 12);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-label="${escape(input.name)}" aria-describedby="md" font-family="${STYLE.font}">`,
    `<desc id="md">${escape(input.description)}${parts.note === undefined || parts.note === "" ? "" : ` ${escape(parts.note)}`}</desc>`,
    ...(sprites === undefined ? [`<style>${mapStyle(embedded, scheme)}</style>`] : []),
    `<rect class="${input.land === undefined ? "bg" : "sea"}" width="${SIZE}" height="${SIZE}"/>`,
    `<clipPath id="mc"><rect x="${clip.left}" y="${clip.top}" width="${clip.right - clip.left}" height="${clip.bottom - clip.top}"/></clipPath>`,
    `<g clip-path="url(#mc)">${parts.map}</g>`,
    ...(embedded ? [] : [textAt("k", 24, 38, 22, input.title, 'font-weight="700"'), textAt("m", 24, 58, 13, input.context), textAt("m", 24, 75, 12, input.vintage)]),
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

/** The best place for a name or number inside an area, from the part of it that is on the map; `undefined` if it is not in view. */
export function spotOf(polys: readonly Polygon[], frame: Rect): Readonly<{ x: number; y: number; width: number }> | undefined {
  const shown = clipPolygons(polys, frame);
  if (shown.length === 0) return undefined;
  const widest = shown.reduce((a, b) => (area(ringBox(b[0]!)) > area(ringBox(a[0]!)) ? b : a));
  const box = ringBox(widest[0]!);
  if (box.right - box.left < 6 || box.bottom - box.top < 6) return undefined;
  const thinned = thin(widest, 3);
  if (thinned.length === 0) return undefined;
  return labelSpot({ type: "Polygon", coordinates: thinned.map((r) => r.map((q) => [...q])) });
}
