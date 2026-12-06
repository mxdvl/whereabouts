/**
 * What the place map is made of: colours for light and dark (checked for contrast in the tests),
 * the canvas, a view that fits a trimmed extent, markers (circles and pills) nudged apart with
 * leader lines, and the SVG shell with its title, description, scale bar and attribution.
 * Pure and deterministic.
 */
import { escape, labelSpot, n, polygons, roundLength, STYLE } from "../render.ts";
import { MARKER_R, markerFont, markerWidth } from "./identity.ts";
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
    [".bg", `fill:${c.bg}`], [".k", `fill:${c.ink}`], [".m", `fill:${c.muted}`], [".nt", `fill:${c.bg}`],
    [".ln", `stroke:${c.line}`], [".ink", `stroke:${c.ink}`], [".rule", `stroke:${c.ink}`], [".mk", `fill:${c.ink};stroke:${c.bg}`], [".t", `fill:${c.ink};stroke:${c.bg}`],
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

// --- the extent: robust to outliers ---

/**
 * The share of postcodes left out at each end of the view, by easting and by northing, so the view is the
 * central 97%: a few far-off postcodes (an island, a mis-coded one) must not shrink the dense core into a corner.
 * The map's note says how many fall outside. Not applied below `TRIM_FROM` postcodes, where every one counts.
 */
export const EXTENT_TRIM = 0.015;
/** Fewer postcodes than this and nothing is trimmed. */
export const TRIM_FROM = 40;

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
  const trim = pts.length < TRIM_FROM ? 0 : EXTENT_TRIM;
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

const overlaps = (a: Rect, b: Rect) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
const inside = (a: Rect, f: Rect) => a.left >= f.left && a.right <= f.right && a.top >= f.top && a.bottom <= f.bottom;

export type Taken = Rect[];

// --- markers: circles and pills, nudged apart ---

export type Marker = Readonly<{ index: number; label: string; x: number; y: number; ax: number; ay: number; moved: boolean; r: number; width: number }>;
export type Spot = Readonly<{ index: number; label: string; x: number; y: number }>;

/** The box a marker covers, with half a pixel of air so two never touch. */
export const markerBox = (m: Pick<Marker, "x" | "y" | "r" | "width">): Rect => ({ left: m.x - m.width / 2 - 1, right: m.x + m.width / 2 + 1, top: m.y - m.r - 1, bottom: m.y + m.r + 1 });

const STEP = 3;
const ANGLES = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12);

/**
 * Markers for `spots`, in the order given: each at its true position if that is free, otherwise at the nearest free place
 * round it, found by walking outwards in 3 px rings and 24 directions (so the same input always gives the same map). A moved
 * marker keeps a thin leader to its true position, drawn under the markers. A marker never overlaps another, so every one stays
 * readable; one that cannot be placed inside the frame is left out (the note names it).
 */
export function placeMarkers(spots: readonly Spot[], { frame, taken }: Readonly<{ frame: Rect; taken: Taken }>, r = MARKER_R): readonly Marker[] {
  const reach = Math.hypot(frame.right - frame.left, frame.bottom - frame.top);
  return spots.flatMap((spot) => {
    const width = markerWidth(spot.label, r);
    const at = (x: number, y: number): Marker => ({ index: spot.index, label: spot.label, x, y, ax: spot.x, ay: spot.y, moved: x !== spot.x || y !== spot.y, r, width });
    for (let radius = 0; radius <= reach; radius += STEP) {
      for (const angle of radius === 0 ? [0] : ANGLES) {
        const marker = at(spot.x + radius * Math.cos(angle), spot.y + radius * Math.sin(angle));
        const box = markerBox(marker);
        if (!inside(box, frame) || taken.some((t) => overlaps(box, t))) continue;
        taken.push(box);
        return [marker];
      }
    }
    return [];
  });
}

/** The leader (thin line and a dot at the true position) of a moved marker; empty when it is where it belongs. */
export const leaderMarkup = (m: Marker): string =>
  m.moved ? `<path class="ln" d="M${n(m.ax)} ${n(m.ay)}L${n(m.x)} ${n(m.y)}" fill="none" stroke-width="1"/><circle class="k" cx="${n(m.ax)}" cy="${n(m.ay)}" r="2"/>` : "";

/** A circle for a one-character label, a pill (same height, as wide as the text) for more. The text is the page's background on its ink. */
export function markerShape(label: string, x: number, y: number, r: number = MARKER_R): string {
  const width = markerWidth(label, r);
  const shape = label.length <= 1
    ? `<circle class="mk" cx="${n(x)}" cy="${n(y)}" r="${r}" stroke-width="1.5"/>`
    : `<rect class="mk" x="${n(x - width / 2)}" y="${n(y - r)}" width="${width}" height="${2 * r}" rx="${r}" stroke-width="1.5"/>`;
  const size = markerFont(r);
  return `${shape}<text class="nt" x="${n(x)}" y="${n(y + size * 0.36)}" text-anchor="middle" font-size="${size}" font-weight="700" pointer-events="none">${escape(label)}</text>`;
}

/** A marker as a link to its place's page, named for assistive technology (`BN1, 1,578 postcodes`). */
export const markerMarkup = (m: Marker, href: string, name: string): string => link(href, name, `<title>${escape(name)}</title>${markerShape(m.label, m.x, m.y, m.r)}`);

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

/** The compact numbered key of a standalone map whose markers are positions: a number and a name per item, in columns, each a link. */
export function numberedKey(items: readonly Readonly<{ name: string; href: string; label: string; count?: number }>[], unit: string | undefined, width: number): Readonly<{ height: number; draw: (x: number, y: number) => string }> {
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
      return link(item.href, `${item.label}. ${item.name}`, `<text class="k" x="${n(tx + 20)}" y="${n(ty)}" text-anchor="end" font-size="11" font-weight="700">${escape(item.label)}</text><text class="k" x="${n(tx + 26)}" y="${n(ty)}" font-size="11">${escape(fit(full(item, counted)))}</text>`);
    }).join(""),
  };
}

/** `Brighton, 5,000 postcodes`: a count in words for a name read aloud. */
export const spoken = (count: number | undefined, unit: string | undefined): string => (count === undefined || unit === undefined ? "" : `, ${count.toLocaleString("en-GB")} ${count === 1 ? unit.replace(/ies$/, "y").replace(/s$/, "") : unit}`);

/** The markers of a map: each item's label at its centre (the middle of its ward, or of its postcodes), nudged clear of the others. */
export function numbering(input: AltInput, view: View, taken: Taken, r = MARKER_R): Readonly<{ leaders: string; marks: readonly string[]; markers: readonly Marker[]; missing: readonly string[] }> {
  const { frame } = view;
  const spots = input.items.flatMap((item, i): Spot[] => {
    // Made of postcodes: at the middle of its postcodes. Otherwise in the middle of its own area.
    const owner = input.ground.find((g) => g.item === i);
    const at = item.position !== undefined ? { x: view.x(item.position[0]), y: view.y(item.position[1]) } : owner === undefined ? undefined : spotOf(project(owner.outline, view), frame);
    return at === undefined || at.x < frame.left || at.x > frame.right || at.y < frame.top || at.y > frame.bottom ? [] : [{ index: i, label: item.label, x: at.x, y: at.y }];
  });
  // Biggest first, so the small places are the ones nudged; ties in list order.
  const markers = placeMarkers(spots.toSorted((a, b) => (input.items[b.index]!.count ?? 0) - (input.items[a.index]!.count ?? 0) || a.index - b.index), { frame, taken }, r).toSorted((a, b) => a.index - b.index);
  const name = (m: Marker) => {
    const item = input.items[m.index]!;
    return `${input.identity ? "" : `${item.label}. `}${item.name}${spoken(item.count, input.itemCountUnit)}`;
  };
  const marks = markers.map((m) => markerMarkup(m, input.items[m.index]!.href, name(m)));
  const shown = new Set(markers.map((m) => m.index));
  return { leaders: markers.map(leaderMarkup).join(""), marks, markers, missing: input.items.flatMap((item, i) => (shown.has(i) ? [] : [item.label])) };
}

export const missingNote = (missing: readonly string[], identity: boolean): string =>
  missing.length === 0 ? "" : `${identity ? "Marker" : "Number"}${missing.length === 1 ? "" : "s"} ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} outside the view.`;
