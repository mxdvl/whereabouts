/**
 * One consistent map style: fixed 800x800 canvas, header, map, footer.
 * Pure and deterministic: the same input always gives the same bytes.
 */

import { FONT_FAMILY } from "./fonts.ts";

type Position = readonly number[];
export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;

/** A rectangle in metres (BNG eastings and northings). */
export type Bounds = Readonly<{ minE: number; minN: number; maxE: number; maxN: number }>;

export const SIZE = 800;
export const MAP = { left: 24, top: 72, right: 776, bottom: 704 } as const;
export const STYLE = { font: `'${FONT_FAMILY}', sans-serif` } as const;



export const LABEL_SIZE = 13;
export const LINE_HEIGHT = 1.2 * LABEL_SIZE;
/** How strongly labels are pulled to the centroid: 1 m of room is worth 1/0.6 m away from it. */
const LABEL_PULL = 0.6;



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
