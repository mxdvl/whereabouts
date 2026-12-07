/**
 * One consistent map style: fixed 800x800 canvas, header, map, footer.
 * Pure and deterministic: the same input always gives the same bytes.
 */

import { FONT_FAMILY } from "./fonts.ts";
import { mapStyle } from "./map-style.ts";

type Position = readonly number[];
export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;

export type MapArea = Readonly<{
  name: string;
  outline: Outline;
  /** Makes the area a link in the SVG (clickable in a browser, ignored when rasterised). */
  href?: string;
  /** A neighbour in the same parent (the default): drawn as a ground tint. One in another parent is only outlined. */
  sibling?: boolean;
}>;

export type MapInput = Readonly<{
  /** A single point to mark, such as a postcode, as `[easting, northing]`. */
  marker?: Readonly<{ label: string; position: readonly [number, number] }>;
  title: string;
  subtitle: string;
  focus: MapArea;
  neighbours: readonly MapArea[];
  /** The parent's boundary (the local authority), in the text colour. */
  parent?: MapArea;
  /** Every other place in the same parent, linked and tinted; names only where they fit. */
  siblings?: readonly MapArea[];
  attribution: readonly string[];
  /**
   * Other areas to draw behind the rest as thin outlines in the neighbours' fill colour with faded names (not links; `href` is ignored), given the part of the plane the
   * map shows. Anything outside the canvas is cut off by the SVG itself, so returning a few too many is fine.
   */
  context?: (visible: Bounds) => readonly MapArea[];
  /**
   * For a page that already shows the title, subtitle and attribution: leave them out and use
   * the room they would take. Standalone maps (PNGs, SVG text) keep them.
   */
  embedded?: boolean;
}>;

/** A rectangle in metres (BNG eastings and northings). */
export type Bounds = Readonly<{ minE: number; minN: number; maxE: number; maxN: number }>;

export const SIZE = 800;
export const MAP = { left: 24, top: 72, right: 776, bottom: 704 } as const;
export const STYLE = { font: `'${FONT_FAMILY}', sans-serif` } as const;



export const LABEL_SIZE = 13;
export const LINE_HEIGHT = 1.2 * LABEL_SIZE;
/** How strongly labels are pulled to the centroid: 1 m of room is worth 1/0.6 m away from it. */
const LABEL_PULL = 0.6;



export function renderNeighbourMap({ title, subtitle, focus, neighbours, parent, siblings = [], attribution, marker, context, embedded = false }: MapInput): string {
  // Embedded: no header above and no attribution below, so the map and the scale bar move out.
  const frame = embedded ? { ...MAP, top: 24, bottom: SIZE - 48 } : MAP;
  const areas = [...neighbours, focus]; // focus last, so it draws on top
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
  for (const { outline } of areas) {
    for (const polygon of polygons(outline)) {
      for (const [e, nn] of polygon[0]!) {
        minE = Math.min(minE, e!); maxE = Math.max(maxE, e!);
        minN = Math.min(minN, nn!); maxN = Math.max(maxN, nn!);
      }
    }
  }
  if (marker) {
    const [e, nn] = marker.position;
    minE = Math.min(minE, e); maxE = Math.max(maxE, e);
    minN = Math.min(minN, nn); maxN = Math.max(maxN, nn);
  }
  const scale = Math.min((frame.right - frame.left) / (maxE - minE), (frame.bottom - frame.top) / (maxN - minN));
  const offsetX = frame.left + ((frame.right - frame.left) - (maxE - minE) * scale) / 2;
  const offsetY = frame.top + ((frame.bottom - frame.top) - (maxN - minN) * scale) / 2;
  // Context outlines cover the whole canvas, under the header and footer too.
  const visible: Bounds = {
    minE: minE - offsetX / scale,
    maxE: minE + (SIZE - offsetX) / scale,
    minN: maxN - (SIZE - offsetY) / scale,
    maxN: maxN + offsetY / scale,
  };
  const x = (e: number) => offsetX + (e - minE) * scale;
  const y = (nn: number) => offsetY + (maxN - nn) * scale; // north is up

  const path = (outline: Outline) =>
    polygons(outline)
      .flatMap((polygon) => polygon.map((ring) => `M${ring.map(([e, nn]) => `${n(x(e!))} ${n(y(nn!))}`).join("L")}Z`))
      .join("");

  const surroundings = context === undefined ? [] : context(visible);
  const drawn = (area: MapArea, cls: string, width: number, extra = "") => {
    const shape = `<path class="${cls}" d="${path(area.outline)}"${extra} stroke-width="${width}" stroke-linejoin="round" fill-rule="evenodd"/>`;
    return area.href === undefined ? shape : `<a href="${escape(area.href)}" aria-label="${escape(area.name)}"><title>${escape(area.name)}</title>${shape}</a>`;
  };
  const nearby = new Set(neighbours.map((a) => a.name));
  const others = siblings.filter((a) => !nearby.has(a.name));
  // Back to front: other siblings, neighbours (tinted when siblings, else only outlined), the selected fill, the parent's boundary, the selected boundary.
  const shapes = [
    ...others.map((area) => drawn(area, "sb", 1)),
    ...neighbours.map((area) => (area.sibling === false ? drawn(area, "ln", 1.2, ' fill="#000" fill-opacity="0"') : drawn(area, "sb", 1.2))),
    `<path class="sel" d="${path(focus.outline)}" fill-rule="evenodd"/>`,
    ...(parent === undefined ? [] : [`<path class="par" d="${path(parent.outline)}" fill="none" stroke-width="2.2" stroke-dasharray="8 4" stroke-linejoin="round"><title>${escape(`${parent.name}, the parent`)}</title></path>`]),
    `<path class="sl" d="${path(focus.outline)}" stroke-width="3.2" stroke-linejoin="round" fill-rule="evenodd"/>`,
  ];

  /** A name at the area's best place, over two lines if it would crowd. `undefined` if it would not fit on the map. */
  function label(area: MapArea, { bold, faded }: { bold: boolean; faded: boolean }): string | undefined {
    const spot = labelSpot(area.outline);
    const lines = splitLabel(area.name, spot.width * scale, bold);
    const reach = (Math.max(...lines.map((line) => textWidth(line, bold))) / 2) + 4;
    const cx = x(spot.x), cy = y(spot.y);
    const fits = cx - reach >= frame.left && cx + reach <= frame.right && cy - LINE_HEIGHT >= frame.top && cy + LINE_HEIGHT <= frame.bottom;
    if (faded && !fits) return undefined;
    const top = cy - ((lines.length - 1) * LINE_HEIGHT) / 2;
    const tspans = lines.map((line, k) => `<tspan x="${n(cx)}" dy="${k === 0 ? 0 : n(LINE_HEIGHT)}">${escape(line)}</tspan>`).join("");
    const look = faded ? `class="m" fill-opacity="0.7"` : bold ? `class="on" stroke-width="3" stroke-linejoin="round" paint-order="stroke"` : `class="t" stroke-width="3" stroke-linejoin="round" paint-order="stroke"`;
    return `<text x="${n(cx)}" y="${n(top)}" text-anchor="middle" pointer-events="none" font-size="${LABEL_SIZE}" font-weight="${bold ? 700 : 400}" ${look}>${tspans}</text>`;
  }

  const labels = [...neighbours.map((area) => label(area, { bold: false, faded: false })), label(focus, { bold: true, faded: false })];
  const surroundingLabels = [...others, ...surroundings].map((area) => label(area, { bold: false, faded: true })).filter((markup) => markup !== undefined);

  const dot = marker
    ? [
        `<circle class="dot" cx="${n(x(marker.position[0]))}" cy="${n(y(marker.position[1]))}" r="6" stroke-width="2"/>`,
        `<text class="on" x="${n(x(marker.position[0]))}" y="${n(y(marker.position[1]) - 12)}" text-anchor="middle" font-size="13" font-weight="700" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${escape(marker.label)}</text>`,
      ]
    : [];

  const bar = roundLength(((frame.right - frame.left) / scale) / 5);
  const barX = frame.left, barY = frame.bottom + 22;
  const barLabel = bar >= 1000 ? `${bar / 1000} km` : `${bar} m`;
  const footer = attribution.map(
    (line, i) => `<text class="m" x="${SIZE - 24}" y="${barY + 14 + i * 13}" text-anchor="end" font-size="10">${escape(line)}</text>`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" font-family="${STYLE.font}">`,
    `<style>${mapStyle(embedded)}</style>`,
    `<defs><clipPath id="mf"><rect x="${frame.left}" y="${frame.top}" width="${frame.right - frame.left}" height="${frame.bottom - frame.top}"/></clipPath></defs>`,
    `<rect class="bg" width="${SIZE}" height="${SIZE}"/>`,
    ...(surroundings.length === 0
      ? []
      : [
          `<g class="cx" fill="none" stroke-width="1" stroke-opacity="0.45" stroke-linejoin="round">${surroundings.map((area) => `<path d="${path(area.outline)}"/>`).join("")}</g>`,
        ]),
    ...(embedded
      ? []
      : [
          `<text class="k" x="24" y="38" font-size="22" font-weight="700">${escape(title)}</text>`,
          `<text class="m" x="24" y="58" font-size="13">${escape(subtitle)}</text>`,
        ]),
    ...surroundingLabels,
    `<g clip-path="url(#mf)">${shapes.join("")}</g>`,
    ...labels,
    ...dot,
    `<path class="rule" d="M${n(barX)} ${n(barY)}h${n(bar * scale)}" stroke-width="2"/>`,
    `<text class="k" x="${n(barX)}" y="${n(barY + 16)}" font-size="11">${barLabel}</text>`,
    ...(embedded ? [] : footer),
    `</svg>`,
    "",
  ].join("\n");
}



/** One line, or two if the name would crowd the edges of `available` px and has a space to break at. */
export function splitLabel(name: string, available: number, bold: boolean): readonly string[] {
  if (textWidth(name, bold) <= available * 0.85) return [name];
  let best: readonly string[] = [name];
  let widest = Infinity;
  for (let i = name.indexOf(" "); i !== -1; i = name.indexOf(" ", i + 1)) {
    const lines = [name.slice(0, i), name.slice(i + 1)] as const;
    const width = Math.max(textWidth(lines[0], bold), textWidth(lines[1], bold));
    if (width < widest) [best, widest] = [lines, width];
  }
  return best;
}

/**
 * Where to put a label, and how wide the area is there: the best place in the largest
 * outer ring (holes included) by `bestPlace`, pulled towards the centroid.
 */
export function labelSpot(outline: Outline): Readonly<{ x: number; y: number; width: number }> {
  const rings = polygons(outline).reduce((a, b) => (Math.abs(ringCentroid(b[0]!).area) > Math.abs(ringCentroid(a[0]!).area) ? b : a));
  const xs = rings[0]!.map(([px]) => px!), ys = rings[0]!.map(([, py]) => py!);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const { x, y } = bestPlace(rings, LABEL_PULL, Math.max(extent / 500, 1));
  const span = spansAt(rings, y).find(([from, to]) => from <= x && x <= to);
  return { x, y, width: span === undefined ? 0 : span[1] - span[0] };
}

/**
 * The point inside the polygon with the best score: its room (distance to the nearest
 * edge, so a label has space all round) minus `pull` times its distance from the
 * centroid (so it stays near the middle). With a pull of 0 this is the pole of
 * inaccessibility, the centre of the biggest inscribed circle.
 *
 * A branch-and-bound search over ever finer square cells (as in Mapbox's polylabel).
 * The score changes by at most 1 + pull per unit moved, which bounds what a cell can still
 * hold, so cells that cannot beat the best are dropped. Accurate to `precision`.
 * Pure and deterministic: ties break on position, never on order of arrival.
 */
export function bestPlace(
  rings: readonly (readonly Position[])[],
  pull: number,
  precision: number,
): Readonly<{ x: number; y: number; room: number }> {
  const outer = rings[0]!;
  const centroid = ringCentroid(outer);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [px, py] of outer) {
    minX = Math.min(minX, px!); maxX = Math.max(maxX, px!);
    minY = Math.min(minY, py!); maxY = Math.max(maxY, py!);
  }
  const size = Math.min(maxX - minX, maxY - minY);
  if (size === 0) return { x: minX, y: minY, room: 0 };

  function cell(x: number, y: number, half: number): Cell {
    const room = signedDistance(rings, x, y);
    const score = room - pull * Math.hypot(x - centroid.x, y - centroid.y);
    return { x, y, half, room, score, potential: score + half * Math.SQRT2 * (1 + pull) };
  }
  function better(p: Cell, q: Cell): boolean {
    return p.score > q.score || (p.score === q.score && (p.x < q.x || (p.x === q.x && p.y < q.y)));
  }

  let half = size / 2;
  const queue: Cell[] = [];
  for (let px = minX; px < maxX; px += size) for (let py = minY; py < maxY; py += size) queue.push(cell(px + half, py + half, half));

  // Seed with the centroid and the bounding-box centre, so the answer is never worse than either.
  let best = [cell(centroid.x, centroid.y, 0), cell((minX + maxX) / 2, (minY + maxY) / 2, 0)].reduce((p, q) => (better(q, p) ? q : p));

  while (queue.length > 0) {
    // Most promising first; position breaks ties so the order never depends on the sort.
    queue.sort((p, q) => q.potential - p.potential || p.x - q.x || p.y - q.y);
    const current = queue.shift()!;
    if (better(current, best)) best = current;
    if (current.potential - best.score <= precision) continue;
    half = current.half / 2;
    for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) queue.push(cell(current.x + dx * half, current.y + dy * half, half));
  }
  return { x: best.x, y: best.y, room: best.room };
}

type Cell = Readonly<{ x: number; y: number; half: number; room: number; score: number; potential: number }>;

/** A nice round scale-bar length in metres for roughly `target` metres. */
export function roundLength(target: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find((s) => s * magnitude >= target) ?? 10;
  return (step === 10 ? 5 : step) * magnitude;
}

/** Signed area and centroid of a ring (shoelace). */
function ringCentroid(ring: readonly Position[]): { area: number; x: number; y: number } {
  let area = 0, x = 0, y = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x0, y0] = ring[i]!, [x1, y1] = ring[i + 1]!;
    const cross = x0! * y1! - x1! * y0!;
    area += cross;
    x += (x0! + x1!) * cross;
    y += (y0! + y1!) * cross;
  }
  area /= 2;
  return area === 0 ? { area: 0, x: ring[0]![0]!, y: ring[0]![1]! } : { area, x: x / (6 * area), y: y / (6 * area) };
}

/** The stretches of a horizontal line at northing `y` that lie inside the polygon (even-odd, so holes count). */
function spansAt(rings: readonly (readonly Position[])[], y: number): readonly (readonly [number, number])[] {
  const crossings: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i]!, [x1, y1] = ring[i + 1]!;
      if ((y0! <= y) !== (y1! <= y)) crossings.push(x0! + ((y - y0!) / (y1! - y0!)) * (x1! - x0!));
    }
  }
  crossings.sort((p, q) => p - q);
  const spans: [number, number][] = [];
  for (let i = 0; i + 1 < crossings.length; i += 2) spans.push([crossings[i]!, crossings[i + 1]!]);
  return spans;
}

/** Distance from (px, py) to the nearest edge of any ring. */
function edgeDistance(rings: readonly (readonly Position[])[], px: number, py: number): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i]!, [x1, y1] = ring[i + 1]!;
      const dx = x1! - x0!, dy = y1! - y0!;
      const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0!) * dx + (py - y0!) * dy) / (dx * dx + dy * dy)));
      best = Math.min(best, Math.hypot(px - (x0! + t * dx), py - (y0! + t * dy)));
    }
  }
  return best;
}

/** Positive inside the polygon (even-odd, so holes are outside), negative outside: the distance to the nearest edge. */
function signedDistance(rings: readonly (readonly Position[])[], px: number, py: number): number {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [x0, y0] = ring[i]!, [x1, y1] = ring[i + 1]!;
      if ((y0! > py) !== (y1! > py) && px < x0! + ((py - y0!) / (y1! - y0!)) * (x1! - x0!)) inside = !inside;
    }
  }
  const d = edgeDistance(rings, px, py);
  return inside ? d : -d;
}

export function polygons(outline: Outline): readonly (readonly (readonly Position[])[])[] {
  return outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates;
}

export function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function n(value: number): string {
  return value.toFixed(1);
}

/** Rough text width in px: IBM Plex Sans averages about 0.55em a character (0.6em in bold). */
export function textWidth(text: string, bold: boolean): number {
  return text.length * LABEL_SIZE * (bold ? 0.6 : 0.55);
}
