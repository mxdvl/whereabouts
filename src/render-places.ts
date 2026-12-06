/**
 * A map of areas, the same style as the ward map (`render.ts`): areas as links, faint context
 * behind, labels from the same label logic, and optionally shading by a count, dots, markers and
 * a legend. Pure and deterministic: the same input always gives the same bytes.
 *
 * The SVG follows the page theme through the same classes the ward map uses; the plain
 * attributes are the light colours resvg draws for PNGs. Every element that names a place is a
 * link (`href`), clickable in a browser and ignored when rasterised.
 */
import { type Bounds, escape, labelSpot, LABEL_SIZE, LINE_HEIGHT, MAP, n, type Outline, polygons, roundLength, rules, SIZE, splitLabel, STYLE, textWidth, type MapArea } from "./render.ts";
import { PALETTE } from "./theme.ts";

export type { MapArea };

/** A point on the map, as `[easting, northing]` in BNG metres. Linked when it has an `href`. */
export type Dot = Readonly<{ position: readonly [number, number]; name?: string; href?: string; label?: string }>;
/** Dots of one colour (an index into `DOT_COLOURS`, so at most ten groups tell apart). */
export type DotGroup = Readonly<{ colour: number; dots: readonly Dot[] }>;
/** One line of the key to dot colours; a link when it names a place. */
export type KeyEntry = Readonly<{ colour: number; label: string; href?: string }>;
/** An area shaded by a count of `unit` (such as postcodes) it holds. */
export type CountedArea = MapArea & Readonly<{ count?: number; /** Unshaded areas are the subject (`focus`, a tint of the glint) unless they are only the ground the dots sit on (`plain`). */ tone?: "focus" | "plain" }>;

export type PlacesMapInput = Readonly<{
  title: string;
  subtitle: string;
  attribution: readonly string[];
  /** Page already shows the title, subtitle and attribution: leave them out. */
  embedded?: boolean;
  /** The areas the map is about, drawn as links. With `shading` each is filled by its `count`. */
  areas: readonly CountedArea[];
  /** Shade `areas` by count; `unit` is what is counted, `areaUnit` what the areas are (both plural). */
  shading?: Readonly<{ unit: string; areaUnit: string }>;
  /** Other areas drawn faint behind: thin outlines with faded names, not links. Given the part of the plane the map shows. */
  context?: readonly MapArea[] | ((visible: Bounds) => readonly MapArea[]);
  dots?: readonly DotGroup[];
  /** Emphasised points with a name beside them. */
  markers?: readonly Dot[];
  /** The key to dot colours, under the map. */
  key?: readonly KeyEntry[];
  /** The part of the plane to show (BNG metres); by default all of `areas`. */
  fit?: Bounds;
}>;

// --- colour: ramps and categories from the palette's hue and lightness, light and dark ---

export type Colour = Readonly<{ hex: string; oklch: string }>;

const srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** oklch to sRGB hex, lowering chroma until the colour is inside sRGB (as CSS gamut mapping does, roughly). */
export function colour(l: number, c: number, h: number): Colour {
  for (let chroma = c; ; chroma -= 0.005) {
    const a = Math.max(chroma, 0) * Math.cos((h * Math.PI) / 180), b = Math.max(chroma, 0) * Math.sin((h * Math.PI) / 180);
    const [ll, mm, ss] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3) as [number, number, number];
    const rgb = [4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss, -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss, -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss];
    if (chroma <= 0 || rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      const hex = rgb.map((v) => Math.round(Math.min(1, Math.max(0, srgb(Math.min(1, Math.max(0, v))))) * 255).toString(16).padStart(2, "0")).join("");
      return { hex: `#${hex}`, oklch: `oklch(${(l * 100).toFixed(1)}% ${c} ${h})` };
    }
  }
}

/** Five steps of the palette's sky hue, light to strong. In the dark scheme the light end sits just above the page. */
export const RAMP = {
  light: [0.93, 0.85, 0.76, 0.67, 0.58].map((l, i) => colour(l, [0.03, 0.06, 0.09, 0.11, 0.12][i]!, 205)),
  dark: [0.36, 0.44, 0.52, 0.6, 0.68].map((l, i) => colour(l, [0.04, 0.06, 0.08, 0.1, 0.11][i]!, 205)),
} as const;

/** Ten tell-apart colours, the palette's glint first, around the hue wheel at one lightness. */
export const DOT_COLOURS = {
  light: [41, 201, 300, 130, 350, 90, 250, 165, 15, 275].map((h) => colour(0.58, 0.17, h)),
  dark: [41, 201, 300, 130, 350, 90, 250, 165, 15, 275].map((h) => colour(0.74, 0.15, h)),
} as const;

// --- counts to bins ---

/** Which of the five ramp steps bin `i` of `k` uses: spread over the ramp, whatever `k` is. */
export const rampStep = (i: number, k: number): number => (k <= 1 ? 3 : Math.round((i * 4) / (k - 1)));

export type Bin = Readonly<{ from: number; to: number; areas: number }>;

/**
 * Up to five bins of equal numbers of areas (quantiles), so each shade means something on a skewed
 * count. Returns the bins in order and the bin each count falls in. Every area is in exactly one bin.
 */
export function shadingBins(counts: readonly number[]): Readonly<{ bins: readonly Bin[]; binOf: (count: number) => number }> {
  const sorted = counts.toSorted((a, b) => a - b);
  const distinct = [...new Set(sorted)];
  const k = Math.min(5, distinct.length);
  const starts = [...new Set(Array.from({ length: k }, (_, i) => sorted[Math.floor((i * sorted.length) / k)]!))];
  const binOf = (count: number) => starts.findLastIndex((start) => start <= count);
  const bins = starts.map((_, i) => {
    const members = sorted.filter((c) => binOf(c) === i);
    return { from: members[0]!, to: members.at(-1)!, areas: members.length };
  });
  return { bins, binOf };
}

// --- geometry ---

type Position = readonly [number, number];
export type Rect = Readonly<{ left: number; top: number; right: number; bottom: number }>;
export type Polygon = readonly (readonly Position[])[];

/** Sutherland-Hodgman against a rectangle. Rings are closed. `undefined` when nothing is left. */
function clipRing(ring: readonly Position[], rect: Rect): readonly Position[] | undefined {
  let points: Position[] = ring.slice(0, -1);
  const edges: readonly (readonly [number, boolean, number])[] = [[0, true, rect.left], [0, false, rect.right], [1, true, rect.top], [1, false, rect.bottom]];
  for (const [axis, greater, value] of edges) {
    const inside = (p: Position) => (greater ? p[axis]! >= value : p[axis]! <= value);
    const cross = (a: Position, b: Position): Position => {
      const t = (value - a[axis]!) / (b[axis]! - a[axis]!);
      return axis === 0 ? [value, a[1]! + t * (b[1]! - a[1]!)] : [a[0]! + t * (b[0]! - a[0]!), value];
    };
    const out: Position[] = [];
    points.forEach((current, i) => {
      const previous = points[(i + points.length - 1) % points.length]!;
      if (inside(current)) {
        if (!inside(previous)) out.push(cross(previous, current));
        out.push(current);
      } else if (inside(previous)) out.push(cross(previous, current));
    });
    points = out;
    if (points.length < 3) return undefined;
  }
  return [...points, points[0]!];
}

export function ringBox(ring: readonly Position[]): Rect {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of ring) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

/** The polygons cut to the rectangle, dropping what lies wholly outside; rings that sit inside are not copied. */
export function clipPolygons(polys: readonly Polygon[], rect: Rect): readonly Polygon[] {
  return polys.flatMap((polygon) => {
    const rings = polygon.flatMap((ring, i) => {
      const box = ringBox(ring);
      if (box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom) return i === 0 ? [undefined] : [];
      const inside = box.left >= rect.left && box.right <= rect.right && box.top >= rect.top && box.bottom <= rect.bottom;
      return [inside ? ring : clipRing(ring, rect)];
    });
    return rings[0] === undefined ? [] : [rings.filter((r) => r !== undefined)];
  });
}

/** Points closer than this to the one before are dropped: detail the screen cannot show, and bytes the page does not need. */
const MIN_STEP = 1.2;
/** Faint context outlines are only a hint of the surroundings. */
const CONTEXT_STEP = 2.5;

/** The rings with points within `step` of the last kept dropped, closed again; rings left with fewer than four points go. */
export function thin(polygon: Polygon, step: number): Polygon {
  return polygon.flatMap((ring) => {
    const kept: Position[] = [];
    for (const point of ring.slice(0, -1)) {
      const last = kept.at(-1);
      if (last === undefined || Math.hypot(point[0] - last[0], point[1] - last[1]) >= step) kept.push(point);
    }
    return kept.length < 3 ? [] : [[...kept, kept[0]!]];
  });
}

/** A path from polygons already in px: rounded to 0.1, points within `MIN_STEP` of the last kept dropped, specks left out. */
export function pathOf(polys: readonly Polygon[], step = MIN_STEP): string {
  return polys
    .flatMap((polygon) => polygon.flatMap((ring) => {
      const kept: Position[] = [];
      for (const point of ring.slice(0, -1)) {
        const last = kept.at(-1);
        if (last === undefined || Math.hypot(point[0] - last[0], point[1] - last[1]) >= step) kept.push(point);
      }
      return kept.length < 3 ? [] : [`M${kept.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`];
    }))
    .join("");
}

// --- layout of the key under the map ---

type Item = Readonly<{ width: number; draw: (x: number, y: number) => string }>;

const KEY_TEXT = 11;
const KEY_ROW = 20;
const KEY_GAP = 16;
const MAX_KEY = 24;
const keyWidth = (text: string) => text.length * KEY_TEXT * 0.55;

/** Items flowed left to right in rows within the map's width: where each goes. A `width` of 0 forces a new row. */
function flow(items: readonly Item[], width: number): readonly (readonly (readonly [Item, number])[])[] {
  const rows: (readonly [Item, number])[][] = [[]];
  let x = 0;
  for (const item of items) {
    if (item.width === 0) { if (rows.at(-1)!.length > 0) rows.push([]); rows.at(-1)!.push([item, 0]); rows.push([]); x = 0; continue; }
    if (x > 0 && x + item.width > width) { rows.push([]); x = 0; }
    rows.at(-1)!.push([item, x]);
    x += item.width + KEY_GAP;
  }
  return rows.filter((row) => row.length > 0);
}

// --- the map ---

const unitOf = (count: number, plural: string) => (count === 1 ? plural.replace(/ies$/, "y").replace(/s$/, "") : plural);
const grouped = (count: number) => count.toLocaleString("en-GB");

export function renderAreasMap(input: PlacesMapInput): string {
  const { title, subtitle, attribution, embedded = false, areas, shading, dots = [], markers = [], key = [] } = input;
  const barY = embedded ? SIZE - 26 : 726;
  const left = MAP.left, right = MAP.right;

  // Key rows first: they take room from the bottom of the map.
  const counts = shading === undefined ? [] : areas.map((a) => a.count ?? 0);
  const { bins, binOf } = shadingBins(counts);
  const items: Item[] = [
    ...(shading === undefined || bins.length === 0
      ? []
      : [
          { width: 0, draw: (x: number, y: number) => `<text class="m" x="${n(x)}" y="${n(y + 11)}" font-size="${KEY_TEXT}" fill="${STYLE.muted}">Shaded by the ${shading.unit} in each ${unitOf(1, shading.areaUnit)}</text>` },
          ...bins.map((bin, i): Item => {
            const range = bin.from === bin.to ? grouped(bin.from) : `${grouped(bin.from)} to ${grouped(bin.to)}`;
            const note = `\u00a0· ${grouped(bin.areas)} ${unitOf(bin.areas, shading.areaUnit)}`;
            return {
              width: 24 + keyWidth(range + note),
              draw: (x, y) => `<rect class="h${rampStep(i, bins.length)}" x="${n(x)}" y="${n(y + 1)}" width="18" height="12" fill="${RAMP.light[rampStep(i, bins.length)]!.hex}"/><text class="t" x="${n(x + 24)}" y="${n(y + 11)}" font-size="${KEY_TEXT}" fill="${STYLE.text}">${escape(range)}<tspan class="m" fill="${STYLE.muted}">${escape(note)}</tspan></text>`,
            };
          }),
        ]),
    ...key.slice(0, MAX_KEY).map((entry): Item => ({
      width: 18 + keyWidth(entry.label),
      draw: (x, y) => {
        const swatch = `<circle class="c${entry.colour}" cx="${n(x + 6)}" cy="${n(y + 7)}" r="5" fill="${DOT_COLOURS.light[entry.colour]!.hex}" stroke="${STYLE.background}" stroke-width="1.5"/>`;
        const text = `<text class="t" x="${n(x + 18)}" y="${n(y + 11)}" font-size="${KEY_TEXT}" fill="${STYLE.text}">${escape(entry.label)}</text>`;
        return entry.href === undefined ? `${swatch}${text}` : `<a href="${escape(entry.href)}" aria-label="${escape(entry.label)}">${swatch}${text}</a>`;
      },
    })),
  ];
  const rows = flow(items, right - left);
  const frame = { left, right, top: embedded ? 24 : MAP.top, bottom: barY - 24 - rows.length * KEY_ROW } as const;
  const keyTop = frame.bottom + 10;

  // What to show: the areas' extent, or `fit`, with some air.
  const extent = (() => {
    if (input.fit !== undefined) return input.fit;
    let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
    for (const { outline } of areas) for (const polygon of polygons(outline)) for (const [e, nn] of polygon[0]!) { minE = Math.min(minE, e!); maxE = Math.max(maxE, e!); minN = Math.min(minN, nn!); maxN = Math.max(maxN, nn!); }
    return { minE, minN, maxE, maxN };
  })();
  const spanE = Math.max(extent.maxE - extent.minE, 200), spanN = Math.max(extent.maxN - extent.minN, 200);
  const scale = Math.min((frame.right - frame.left) / spanE, (frame.bottom - frame.top) / spanN);
  const offsetX = frame.left + ((frame.right - frame.left) - spanE * scale) / 2;
  const offsetY = frame.top + ((frame.bottom - frame.top) - spanN * scale) / 2;
  const minE = (extent.minE + extent.maxE) / 2 - spanE / 2, maxN = (extent.minN + extent.maxN) / 2 + spanN / 2;
  const x = (e: number) => offsetX + (e - minE) * scale;
  const y = (nn: number) => offsetY + (maxN - nn) * scale;
  const visible: Bounds = { minE: minE - offsetX / scale, maxE: minE + (SIZE - offsetX) / scale, minN: maxN - (SIZE - offsetY) / scale, maxN: maxN + offsetY / scale };

  const project = (outline: Outline): readonly Polygon[] => polygons(outline).map((polygon) => polygon.map((ring) => ring.map(([e, nn]): Position => [x(e!), y(nn!)])));
  /** Drawn to a margin round the map; the SVG clip hides the rest, and the cut edges with it. */
  const margin: Rect = { left: frame.left - 40, right: frame.right + 40, top: frame.top - 40, bottom: frame.bottom + 40 };
  const exact: Rect = frame;

  const placed: Rect[] = [];
  const free = (box: Rect) => placed.every((p) => box.right < p.left || box.left > p.right || box.bottom < p.top || box.top > p.bottom);

  /** A name at the best place of the part of the area on the map, over two lines if it would crowd; `undefined` if it does not fit or crowds another. */
  function label(name: string, polys: readonly Polygon[], { bold, faded }: { bold: boolean; faded: boolean }): string | undefined {
    const shown = clipPolygons(polys, exact);
    if (shown.length === 0) return undefined;
    const widest = shown.reduce((a, b) => (ringBox(b[0]!).right - ringBox(b[0]!).left > ringBox(a[0]!).right - ringBox(a[0]!).left ? b : a));
    const box = ringBox(widest[0]!);
    if (box.right - box.left < 24 || box.bottom - box.top < LINE_HEIGHT) return undefined;
    // A label needs the shape, not the detail: thinning to 3 px keeps the room it has and costs a tenth as much.
    const spot = labelSpot({ type: "Polygon", coordinates: thin(widest, 3).map((r) => r.map((q) => [...q])) as never });
    const lines = splitLabel(name, spot.width, bold);
    const reach = Math.max(...lines.map((line) => textWidth(line, bold))) / 2 + 2;
    const fits = spot.width >= reach * 1.4 || faded === false && lines.length === 2 && spot.width >= reach;
    const cx = spot.x, cy = spot.y;
    const text: Rect = { left: cx - reach, right: cx + reach, top: cy - (lines.length * LINE_HEIGHT) / 2, bottom: cy + (lines.length * LINE_HEIGHT) / 2 };
    if (!fits || cx - reach < frame.left || cx + reach > frame.right || text.top < frame.top || text.bottom > frame.bottom || !free(text)) return undefined;
    placed.push(text);
    const top = cy - ((lines.length - 1) * LINE_HEIGHT) / 2;
    const tspans = lines.map((line, k) => `<tspan x="${n(cx)}" dy="${k === 0 ? 0 : n(LINE_HEIGHT)}">${escape(line)}</tspan>`).join("");
    const look = faded ? `class="m" fill="${STYLE.muted}" fill-opacity="0.7"` : `class="t th" fill="${STYLE.text}" stroke="${STYLE.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`;
    return `<text x="${n(cx)}" y="${n(top)}" text-anchor="middle" pointer-events="none" font-size="${LABEL_SIZE}" font-weight="${bold ? 700 : 400}" ${look}>${tspans}</text>`;
  }

  const context = typeof input.context === "function" ? input.context(visible) : (input.context ?? []);
  const contextPolys = context.map((c) => ({ name: c.name, polys: project(c.outline) }));
  const areaPolys = areas.map((a) => ({ area: a, polys: project(a.outline) }));

  // Biggest first: the big areas keep their names when labels crowd.
  const sizeOf = (polys: readonly Polygon[]) => polys.reduce((m, p) => Math.max(m, (ringBox(p[0]!).right - ringBox(p[0]!).left) * (ringBox(p[0]!).bottom - ringBox(p[0]!).top)), 0);
  const labelled = new Map<CountedArea, string | undefined>();
  for (const { area: a, polys } of areaPolys.toSorted((p, q) => sizeOf(q.polys) - sizeOf(p.polys))) labelled.set(a, label(a.name, polys, { bold: shading === undefined, faded: false }));
  const contextLabels = contextPolys.toSorted((p, q) => sizeOf(q.polys) - sizeOf(p.polys)).map(({ name, polys }) => label(name, polys, { bold: false, faded: true })).filter((m) => m !== undefined);

  const shapes = areaPolys.map(({ area: a, polys }) => {
    const bin = shading === undefined ? -1 : binOf(a.count ?? 0);
    const step = bin < 0 ? -1 : rampStep(bin, bins.length);
    const attrs = bin < 0
      ? a.tone === "plain" ? `class="nb" fill="${STYLE.neighbour.fill}"` : `class="ch" fill="${STYLE.focus.fill}" fill-opacity="0.3"`
      : `class="h${step}" fill="${RAMP.light[step]!.hex}"`;
    const description = a.count === undefined || shading === undefined ? a.name : `${a.name}, ${grouped(a.count)} ${unitOf(a.count, shading.unit)}`;
    const shape = `<path ${attrs} d="${pathOf(clipPolygons(polys, margin))}" stroke="${STYLE.background}" stroke-width="1.2" stroke-linejoin="round" fill-rule="evenodd"/>`;
    return a.href === undefined ? shape : `<a href="${escape(a.href)}" aria-label="${escape(description)}"><title>${escape(description)}</title>${shape}</a>`;
  });

  // Dots: those without a link of their own in one path per colour, the rest as links.
  const dotMarks = dots.flatMap(({ colour: c, dots: list }) => {
    const inFrame = (d: Dot): d is Dot & { position: Position } => x(d.position[0]) >= frame.left - 6 && x(d.position[0]) <= frame.right + 6 && y(d.position[1]) >= frame.top - 6 && y(d.position[1]) <= frame.bottom + 6;
    const visibleDots = list.filter(inFrame);
    const plain = [...new Set(visibleDots.filter((d) => d.href === undefined).map((d) => `M${n(x(d.position[0]))} ${n(y(d.position[1]))}h0`))];
    const linked = visibleDots.filter((d) => d.href !== undefined).map((d) => {
      const cx = x(d.position[0]), cy = y(d.position[1]);
      const circle = `<circle class="c${c}" cx="${n(cx)}" cy="${n(cy)}" r="5" fill="${DOT_COLOURS.light[c]!.hex}" stroke="${STYLE.background}" stroke-width="1.5"/>`;
      const name = d.name ?? d.label ?? "";
      const tag = d.label === undefined ? "" : (() => {
        const box: Rect = { left: cx + 8, right: cx + 8 + textWidth(d.label, false), top: cy - 7, bottom: cy + 7 };
        if (box.right > frame.right || !free(box)) return "";
        placed.push(box);
        return `<text class="t th" x="${n(cx + 8)}" y="${n(cy + 4)}" font-size="${KEY_TEXT}" fill="${STYLE.text}" stroke="${STYLE.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${escape(d.label)}</text>`;
      })();
      return `<a href="${escape(d.href!)}" aria-label="${escape(name)}"><title>${escape(name)}</title>${circle}${tag}</a>`;
    });
    return [
      ...(plain.length === 0 ? [] : [`<path class="d${c}" d="${plain.join("")}" fill="none" stroke="${DOT_COLOURS.light[c]!.hex}" stroke-width="6" stroke-linecap="round"/>`]),
      ...linked,
    ];
  });

  const markerMarks = markers.flatMap((m) => {
    const cx = x(m.position[0]), cy = y(m.position[1]);
    const circle = `<circle class="dot" cx="${n(cx)}" cy="${n(cy)}" r="6" fill="${STYLE.text}" stroke="${STYLE.background}" stroke-width="2"/>`;
    const text = m.label === undefined ? "" : `<text class="t th" x="${n(cx)}" y="${n(cy - 12)}" text-anchor="middle" font-size="13" font-weight="700" fill="${STYLE.text}" stroke="${STYLE.background}" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${escape(m.label)}</text>`;
    const mark = `${circle}${text}`;
    return [m.href === undefined ? mark : `<a href="${escape(m.href)}" aria-label="${escape(m.name ?? m.label ?? "")}">${mark}</a>`];
  });

  const bar = roundLength((frame.right - frame.left) / scale / 5);
  const barLabel = bar >= 1000 ? `${bar / 1000} km` : `${bar} m`;
  const footer = attribution.map((line, i) => `<text class="m" x="${SIZE - 24}" y="${barY + 14 + i * 13}" text-anchor="end" font-size="10" fill="${STYLE.muted}">${escape(line)}</text>`);
  const keyMarks = rows.flatMap((row, r) => row.map(([item, offset]) => item.draw(left + offset, keyTop + r * KEY_ROW)));

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" font-family="${STYLE.font}">`,
    `<style>${stylesheet()}</style>`,
    `<defs><clipPath id="map"><rect x="${frame.left}" y="${frame.top}" width="${frame.right - frame.left}" height="${frame.bottom - frame.top}"/></clipPath></defs>`,
    `<rect class="bg" width="${SIZE}" height="${SIZE}" fill="${STYLE.background}"/>`,
    ...(embedded
      ? []
      : [
          `<text class="t" x="24" y="38" font-size="22" font-weight="700" fill="${STYLE.text}">${escape(title)}</text>`,
          `<text class="m" x="24" y="58" font-size="13" fill="${STYLE.muted}">${escape(subtitle)}</text>`,
        ]),
    `<g clip-path="url(#map)">`,
    ...(contextPolys.length === 0
      ? []
      : [`<g class="ol" fill="none" stroke="${STYLE.neighbour.fill}" stroke-width="1" stroke-linejoin="round"><path d="${pathOf(contextPolys.flatMap(({ polys }) => clipPolygons(polys, margin)), CONTEXT_STEP)}"/></g>`]),
    ...contextLabels,
    ...shapes,
    ...[...labelled.values()].filter((m) => m !== undefined),
    ...dotMarks,
    ...markerMarks,
    `</g>`,
    ...keyMarks,
    `<path class="rule" d="M${n(left)} ${n(barY)}h${n(bar * scale)}" stroke="${STYLE.text}" stroke-width="2"/>`,
    `<text class="t" x="${n(left)}" y="${n(barY + 16)}" font-size="11" fill="${STYLE.text}">${barLabel}</text>`,
    ...(embedded ? [] : footer),
    `</svg>`,
    "",
  ].join("\n");
}

/** The ward map's classes plus shading, dot colours and label halos, light by default and dark in the dark scheme. */
function stylesheet(): string {
  const extra = (scheme: "light" | "dark", format: "hex" | "oklch") => {
    const dark = scheme === "dark";
    const background = (dark ? PALETTE.darkClouds : PALETTE.clouds)[format];
    return [
      [".th", `stroke:${background}`],
      [".ch", `fill:${PALETTE.glint[format]}`],
      ...RAMP[scheme].map((c, i) => [`.h${i}`, `fill:${c[format]}`]),
      ...DOT_COLOURS[scheme].flatMap((c, i) => [[`.c${i}`, `fill:${c[format]};stroke:${background}`], [`.d${i}`, `stroke:${c[format]}`]]),
    ].map(([selector, declarations]) => `${selector}{${declarations}}`).join("");
  };
  return [
    `@media (prefers-color-scheme: dark){${rules("dark", "hex")}${extra("dark", "hex")}}`,
    `@supports (color: oklch(0% 0 0)){${rules("light", "oklch")}${extra("light", "oklch")}@media (prefers-color-scheme: dark){${rules("dark", "oklch")}${extra("dark", "oklch")}}}`,
  ].join("");
}
