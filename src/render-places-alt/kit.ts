/**
 * What the alternative place maps share: colours for light and dark (checked for contrast in
 * the tests), the canvas, a view that fits a trimmed extent, collision-aware labels and
 * markers, and the SVG shell with its title, description, scale bar and attribution.
 * Pure and deterministic.
 */
import { LABEL_SIZE, escape, labelSpot, n, polygons, roundLength, textWidth, STYLE } from "../render.ts";
import { clipPolygons, colour, pathOf, ringBox, thin, type Polygon, type Rect } from "../render-places.ts";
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
  /** Six steps of one hue from the faintest that still shows to the strongest. */
  cells: readonly string[];
  /** Five soft steps for shading wards behind dots: ink stays readable on all of them. */
  soft: readonly string[];
}>;

const steps = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

export const COLOURS: Readonly<Record<"light" | "dark", Palette>> = {
  light: {
    bg: PALETTE.clouds.hex, ink: PALETTE.earth.hex, muted: PALETTE.muted.hex, ground: PALETTE.skies.hex, line: "#5f8588",
    cells: steps(0.76, 0.36, 6).map((l, i) => colour(l, 0.05 + i * 0.012, 215).hex),
    soft: steps(0.93, 0.78, 5).map((l, i) => colour(l, 0.02 + i * 0.01, 205).hex),
  },
  dark: {
    bg: PALETTE.darkClouds.hex, ink: PALETTE.clouds.hex, muted: PALETTE.mutedDark.hex, ground: colour(0.4, 0.045, 205).hex, line: "#7ea9ae",
    cells: steps(0.52, 0.9, 6).map((l, i) => colour(l, 0.07 + i * 0.01, 205).hex),
    soft: steps(0.34, 0.5, 5).map((l, i) => colour(l, 0.05 + i * 0.01, 205).hex),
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
    [".bg", `fill:${c.bg}`], [".k", `fill:${c.ink}`], [".m", `fill:${c.muted}`], [".nt", `fill:${c.bg}`],
    [".t", `fill:${c.ink};stroke:${c.bg}`], [".tm", `fill:${c.muted};stroke:${c.bg}`],
    [".ln", `stroke:${c.line}`], [".ink", `stroke:${c.ink}`], [".rule", `stroke:${c.ink}`], [".mk", `fill:${c.ink};stroke:${c.bg}`],
    [".gd", `fill:${c.ground};stroke:${c.bg}`], [".cx", `stroke:${c.line}`], [".sg", `stroke:${c.line}`], [".pb", `fill:none;stroke:${c.line}`],
    ...c.cells.map((hex, i) => [`.c${i}`, `fill:${hex}`]),
    ...c.soft.map((hex, i) => [`.s${i}`, `fill:${hex}`]),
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

// --- the extent: robust to outliers ---

/** How much of each end of the postcodes (by easting and by northing) is left out of the view: a few far-off postcodes must not shrink the dense core. */
export const TRIM = 0.015;

export type Extent = Readonly<{ bounds: Bounds; outside: number }>;

const boxOf = (outline: Outline): Bounds => {
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
  for (const polygon of polygons(outline)) for (const [e, nn] of polygon[0]!) { minE = Math.min(minE, e!); maxE = Math.max(maxE, e!); minN = Math.min(minN, nn!); maxN = Math.max(maxN, nn!); }
  return { minE, minN, maxE, maxN };
};

/** The central part of the postcodes, padded; or all the areas when there are no postcodes. `outside` counts the postcodes left out. */
export function extentOf(input: AltInput, pad = 0.07): Extent {
  const pts = input.points;
  if (pts.length === 0) {
    const boxes = input.ground.map((g) => boxOf(g.outline));
    return { bounds: { minE: Math.min(...boxes.map((b) => b.minE)), maxE: Math.max(...boxes.map((b) => b.maxE)), minN: Math.min(...boxes.map((b) => b.minN)), maxN: Math.max(...boxes.map((b) => b.maxN)) }, outside: 0 };
  }
  const quantile = (values: ArrayLike<number>, q: number) => values[Math.min(values.length - 1, Math.max(0, Math.round(q * (values.length - 1))))]!;
  const es = Float64Array.from(pts.map((p) => p.e)).sort(), ns = Float64Array.from(pts.map((p) => p.n)).sort();
  const trim = pts.length < 40 ? 0 : TRIM;
  const lo = { e: quantile(es, trim), n: quantile(ns, trim) }, hi = { e: quantile(es, 1 - trim), n: quantile(ns, 1 - trim) };
  const dE = Math.max((hi.e - lo.e) * pad, 120), dN = Math.max((hi.n - lo.n) * pad, 120);
  const bounds = { minE: lo.e - dE, maxE: hi.e + dE, minN: lo.n - dN, maxN: hi.n + dN };
  const outside = pts.filter((p) => p.e < bounds.minE || p.e > bounds.maxE || p.n < bounds.minN || p.n > bounds.maxN).length;
  return { bounds, outside };
}

/** The honest sentence about what the view leaves out; empty when it leaves nothing out. */
export const outsideNote = (outside: number, total: number): string =>
  outside === 0 ? "" : `The view is centred on where most postcodes are: ${outside.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} postcodes lie outside it.`;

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

// --- collisions: a grid of how crowded the map is, labels and markers that avoid it ---

export type Grid = Readonly<{ add: (x: number, y: number, weight?: number) => void; crowd: (r: Rect) => number }>;

/** Counts of things (dots, filled cells) in 6 px squares; `crowd` sums them under a rectangle. */
export function grid(frame: Rect, cell = 6): Grid {
  const cols = Math.ceil((frame.right - frame.left) / cell) + 1, rows = Math.ceil((frame.bottom - frame.top) / cell) + 1;
  const counts = new Uint16Array(cols * rows);
  const at = (x: number, y: number) => ({ c: Math.floor((x - frame.left) / cell), r: Math.floor((y - frame.top) / cell) });
  return {
    add: (x, y, weight = 1) => {
      const { c, r } = at(x, y);
      if (c >= 0 && c < cols && r >= 0 && r < rows) counts[r * cols + c]! += weight;
    },
    crowd: (rect) => {
      const a = at(rect.left, rect.top), b = at(rect.right, rect.bottom);
      let sum = 0;
      for (let r = Math.max(a.r, 0); r <= Math.min(b.r, rows - 1); r++) for (let c = Math.max(a.c, 0); c <= Math.min(b.c, cols - 1); c++) sum += counts[r * cols + c]!;
      return sum;
    },
  };
}

const overlaps = (a: Rect, b: Rect) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
const inside = (a: Rect, f: Rect) => a.left >= f.left && a.right <= f.right && a.top >= f.top && a.bottom <= f.bottom;
const inflate = (r: Rect, by: number): Rect => ({ left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by });

export type Taken = Rect[];

export type Label = Readonly<{ lines: readonly string[]; x: number; y: number; box: Rect; leader?: readonly [number, number, number, number]; anchor: Position; bold: boolean }>;

export const LABEL = { size: LABEL_SIZE, line: 15.5 } as const;

/** Break a name over two lines at the space nearest the middle. */
export function twoLines(text: string): readonly string[] {
  const mid = text.length / 2;
  let best = -1;
  for (let i = text.indexOf(" "); i !== -1; i = text.indexOf(" ", i + 1)) if (best === -1 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  return best === -1 ? [text] : [text.slice(0, best), text.slice(best + 1)];
}

const DIRECTIONS = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8);
const RADII = [0, 22, 40, 62, 90, 124];

/**
 * The best place for a name near `anchor`: where it crowds the least of what is already on the map, and clear of other
 * names, trying the anchor first and then ever further out with a leader line back to the anchor. `undefined` when there is
 * no clear place within reach: a hidden name is better than a name cut through by dots.
 */
export function placeLabel(text: string, anchor: Position, { frame, taken, crowd, limit, bold = false, room = Infinity }: Readonly<{ frame: Rect; taken: Taken; crowd: Grid; limit: number; bold?: boolean; room?: number }>): Label | undefined {
  const variants = [[text], ...(text.includes(" ") ? [twoLines(text)] : [])].filter((lines) => lines.length === 1 || lines.length === 2);
  let best: { label: Label; cost: number } | undefined;
  for (const lines of variants) {
    const width = Math.max(...lines.map((l) => textWidth(l, bold))) * 1.06 + 6, height = lines.length * LABEL.line + 2;
    for (const radius of RADII) {
      for (const angle of radius === 0 ? [0] : DIRECTIONS) {
        const cx = anchor[0] + radius * Math.cos(angle) * (radius === 0 ? 0 : 1 + width / 140), cy = anchor[1] + radius * Math.sin(angle);
        const box: Rect = { left: cx - width / 2, right: cx + width / 2, top: cy - height / 2, bottom: cy + height / 2 };
        if (!inside(box, frame) || taken.some((t) => overlaps(box, inflate(t, 2)))) continue;
        const crowded = crowd.crowd(box);
        if (crowded > limit) continue;
        // Inside the area (radius 0) the name must fit its room; elsewhere it points back with a leader.
        if (radius === 0 && width > room) continue;
        const cost = crowded * 4 + radius * 0.4 + (lines.length - 1) * 6 + (radius > 0 ? 8 : 0);
        if (best === undefined || cost < best.cost) {
          const leader = radius === 0 ? undefined : leaderFrom(box, anchor);
          best = { label: { lines, x: cx, y: cy - ((lines.length - 1) * LABEL.line) / 2 + 4.5, box, anchor, bold, ...(leader === undefined ? {} : { leader }) }, cost };
        }
      }
    }
  }
  if (best !== undefined) taken.push(best.label.box);
  return best?.label;
}

/** From the nearest point of the label's box to the anchor. */
function leaderFrom(box: Rect, anchor: Position): readonly [number, number, number, number] {
  const x = Math.min(Math.max(anchor[0], box.left), box.right), y = Math.min(Math.max(anchor[1], box.top), box.bottom);
  return [x, y, anchor[0], anchor[1]];
}

export function labelMarkup(label: Label): string {
  const tspans = label.lines.map((line, i) => `<tspan x="${n(label.x)}" dy="${i === 0 ? 0 : LABEL.line}">${escape(line)}</tspan>`).join("");
  const leader = label.leader === undefined
    ? ""
    : `<path class="ln" d="M${n(label.leader[0])} ${n(label.leader[1])}L${n(label.leader[2])} ${n(label.leader[3])}" fill="none" stroke-width="1"/><circle class="k" cx="${n(label.anchor[0])}" cy="${n(label.anchor[1])}" r="2"/>`;
  return `${leader}<text class="t" x="${n(label.x)}" y="${n(label.y)}" text-anchor="middle" font-size="${LABEL.size}" font-weight="${label.bold ? 700 : 400}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${tspans}</text>`;
}

// --- numbered markers ---

export type Marker = Readonly<{ number: number; x: number; y: number; ax: number; ay: number; moved: boolean; r: number; wide: number }>;

export const MARKER_R = 9;

/** Markers for `spots` in order: each at its spot, or the nearest free place round it (with a leader back), so numbers never overlap. */
export function placeMarkers(spots: readonly Readonly<{ number: number; x: number; y: number }>[], { frame, taken }: Readonly<{ frame: Rect; taken: Taken }>, r = MARKER_R): readonly Marker[] {
  return spots.flatMap((spot) => {
    const wide = spot.number >= 100 ? 7 : 0;
    const box = (x: number, y: number): Rect => ({ left: x - r - wide, right: x + r + wide, top: y - r, bottom: y + r });
    let chosen: Position | undefined;
    outer: for (const radius of [0, 2 * r + 3, 4 * r + 6, 6 * r + 9, 8 * r + 12]) {
      for (const angle of radius === 0 ? [0] : DIRECTIONS) {
        const x = spot.x + radius * Math.cos(angle), y = spot.y + radius * Math.sin(angle);
        if (!inside(box(x, y), frame) || taken.some((t) => overlaps(box(x, y), t))) continue;
        chosen = [x, y];
        break outer;
      }
    }
    if (chosen === undefined) return [];
    taken.push(inflate(box(chosen[0], chosen[1]), 1));
    return [{ number: spot.number, x: chosen[0], y: chosen[1], ax: spot.x, ay: spot.y, moved: Math.hypot(chosen[0] - spot.x, chosen[1] - spot.y) > 0.5, r, wide }];
  });
}

export function markerMarkup(marker: Marker, href: string, name: string): string {
  const { x, y, r, wide } = marker;
  const leader = marker.moved ? `<path class="ln" d="M${n(marker.ax)} ${n(marker.ay)}L${n(x)} ${n(y)}" fill="none" stroke-width="1"/><circle class="k" cx="${n(marker.ax)}" cy="${n(marker.ay)}" r="2"/>` : "";
  const shape = wide === 0 ? `<circle class="mk" cx="${n(x)}" cy="${n(y)}" r="${r}" stroke-width="1.5"/>` : `<rect class="mk" x="${n(x - r - wide)}" y="${n(y - r)}" width="${2 * (r + wide)}" height="${2 * r}" rx="${r}" stroke-width="1.5"/>`;
  const text = `<text class="nt" x="${n(x)}" y="${n(y + (r >= 9 ? 4 : 3.2))}" text-anchor="middle" font-size="${r >= 9 ? 11 : 9}" font-weight="700" pointer-events="none">${marker.number}</text>`;
  return `${leader}${link(href, name, `<title>${escape(name)}</title>${shape}${text}`)}`;
}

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

export const pxBox = (xs: readonly number[], ys: readonly number[]): Rect => ({ left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) });

/** A thin legend swatch row helper: the scale bar of a ramp with its end labels. */
export function rampLegend(x: number, y: number, classes: readonly string[], low: string, high: string, caption: string): string {
  const w = 26;
  const swatches = classes.map((cls, i) => `<rect class="${cls}" x="${n(x + i * w)}" y="${n(y)}" width="${w}" height="12"/>`).join("");
  const end = x + classes.length * w;
  return [
    textAt("k", x, y - 6, 11, caption),
    swatches,
    `<rect class="pb" x="${n(x)}" y="${n(y)}" width="${classes.length * w}" height="12" fill="none" stroke-width="0.8"/>`,
    textAt("k", x, y + 26, 11, low),
    textAt("k", end, y + 26, 11, high, 'text-anchor="end"'),
  ].join("");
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

/** The numbered key of a standalone map: a number and a name per item, in columns, each a link. */
export function numberedKey(items: readonly Readonly<{ name: string; href: string; count?: number }>[], unit: string | undefined, width: number): Readonly<{ height: number; draw: (x: number, y: number) => string }> {
  const full = (item: (typeof items)[number], counted: boolean) => `${item.name}${!counted || item.count === undefined || unit === undefined ? "" : ` — ${item.count.toLocaleString("en-GB")}`}`;
  const longest = Math.max(...items.map((i) => full(i, true).length)) * 11 * 0.55 + 30;
  // As many columns as keep it to about ten rows, at most six; counts only when the columns are wide enough for them.
  const cols = Math.max(1, Math.min(items.length, 6, Math.max(Math.floor(width / longest), Math.ceil(items.length / 10))));
  const rows = Math.ceil(items.length / cols), colWidth = width / cols;
  const counted = colWidth >= longest;
  const fit = (text: string) => (text.length * 11 * 0.55 > colWidth - 34 ? `${text.slice(0, Math.max(3, Math.floor((colWidth - 34) / 6.05) - 1))}…` : text);
  return {
    height: rows * 14 + 4,
    draw: (x, y) => items.map((item, i) => {
      const c = Math.floor(i / rows), r = i % rows;
      const tx = x + c * colWidth, ty = y + r * 14 + 11;
      return link(item.href, `${i + 1}. ${item.name}`, `<text class="k" x="${n(tx + 20)}" y="${n(ty)}" text-anchor="end" font-size="11" font-weight="700">${i + 1}</text><text class="k" x="${n(tx + 26)}" y="${n(ty)}" font-size="11">${escape(fit(full(item, counted)))}</text>`);
    }).join(""),
  };
}

/** The numbered markers of a map: each item's number at its centre (the middle of its ward, or of its postcodes), nudged clear of the others. */
export function numbering(input: AltInput, view: View, taken: Taken, r = MARKER_R): Readonly<{ marks: readonly string[]; missing: readonly number[] }> {
  const { frame } = view;
  const spots = input.items.flatMap((item, i) => {
    // Made of postcodes: at the middle of its postcodes. Otherwise in the middle of its own area.
    const owner = input.ground.find((g) => g.item === i);
    const at = item.position !== undefined ? { x: view.x(item.position[0]), y: view.y(item.position[1]) } : owner === undefined ? undefined : spotOf(project(owner.outline, view), frame);
    return at === undefined || at.x < frame.left || at.x > frame.right || at.y < frame.top || at.y > frame.bottom ? [] : [{ number: i + 1, x: at.x, y: at.y }];
  });
  // Biggest first, so the small places are the ones nudged.
  const markers = placeMarkers(spots.toSorted((a, b) => (input.items[b.number - 1]!.count ?? 0) - (input.items[a.number - 1]!.count ?? 0) || a.number - b.number), { frame, taken }, r);
  const marks = markers.toSorted((a, b) => a.number - b.number).map((m) => markerMarkup(m, input.items[m.number - 1]!.href, `${m.number}. ${input.items[m.number - 1]!.name}${countText(input.items[m.number - 1]!.count, input.itemCountUnit)}`));
  const missing = input.items.map((_, i) => i + 1).filter((number) => !markers.some((m) => m.number === number));
  return { marks, missing };
}

export const missingNote = (missing: readonly number[]): string =>
  missing.length === 0 ? "" : `${missing.length === 1 ? "Number" : "Numbers"} ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} outside the view.`;

/** A sample numbered marker and its words, for a legend row at `y`; returns the markup and where the next item can start. */
export function markerKey(x: number, y: number, words: string): Readonly<{ markup: string; end: number }> {
  return {
    markup: `<circle class="mk" cx="${x + 8}" cy="${y}" r="${MARKER_R - 2}" stroke-width="1.5"/>${textAt("nt", x + 8, y + 3.5, 10, "3", 'text-anchor="middle" font-weight="700"')}${textAt("k", x + 22, y + 4, 11, words)}`,
    end: x + 22 + words.length * 6.1,
  };
}
