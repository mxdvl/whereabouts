/**
 * One consistent map style: fixed 800x800 canvas, header, map, footer.
 * Pure and deterministic: the same input always gives the same bytes.
 */

import { FONT_FAMILY } from "./fonts.ts";
import { PALETTE } from "./theme.ts";

type Position = readonly number[];
type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;

export type MapArea = Readonly<{
  name: string;
  outline: Outline;
  /** Makes the area a link in the SVG (clickable in a browser, ignored when rasterised). */
  href?: string;
}>;

export type MapInput = Readonly<{
  /** A single point to mark, such as a postcode, as `[easting, northing]`. */
  marker?: Readonly<{ label: string; position: readonly [number, number] }>;
  title: string;
  subtitle: string;
  focus: MapArea;
  neighbours: readonly MapArea[];
  attribution: readonly string[];
}>;

const SIZE = 800;
const MAP = { left: 24, top: 72, right: 776, bottom: 704 } as const;
const STYLE = {
  background: PALETTE.clouds.hex,
  text: PALETTE.earth.hex,
  muted: PALETTE.muted.hex,
  neighbour: { fill: PALETTE.skies.hex, stroke: PALETTE.clouds.hex },
  focus: { fill: PALETTE.glint.hex, stroke: PALETTE.clouds.hex },
  font: `'${FONT_FAMILY}', sans-serif`,
} as const;

const polygons = (outline: Outline): readonly (readonly (readonly Position[])[])[] =>
  outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates;

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const n = (value: number) => value.toFixed(1);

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

/** Metres above and below the centroid to also try, looking for freer space. */
const LABEL_OFFSETS = [0, 100, -100, 200, -200, 500, -500] as const;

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

/** Distance from (px, py) to the nearest edge of any ring: how much room there is around a point. */
function clearance(rings: readonly (readonly Position[])[], px: number, py: number): number {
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

/**
 * Where to put a label. Start at the centroid of the largest outer ring. At that
 * northing and at a few heights above and below it, take the stretch of the area
 * that contains the centroid's easting and centre in it. Of those candidates the one
 * with the most room all round (the farthest from any edge, so both sideways and
 * up and down) wins, the nearest to the centroid on ties.
 */
export function labelPoint(outline: Outline): readonly [number, number] {
  const largest = polygons(outline).reduce((a, b) =>
    Math.abs(ringCentroid(b[0]!).area) > Math.abs(ringCentroid(a[0]!).area) ? b : a,
  );
  const { x: cx, y: cy } = ringCentroid(largest[0]!);
  let best: { room: number; x: number; y: number } | undefined;
  for (const offset of LABEL_OFFSETS) {
    const y = cy + offset;
    const spans = spansAt(largest, y);
    if (spans.length === 0) continue;
    const distance = ([from, to]: readonly [number, number]) => (cx < from ? from - cx : cx > to ? cx - to : 0);
    const span = spans.reduce((p, q) => (distance(q) < distance(p) ? q : p));
    // Off the centroid's row, only a stretch that really contains its easting is "the same place".
    if (offset !== 0 && distance(span) > 0) continue;
    const x = (span[0] + span[1]) / 2;
    const room = clearance(largest, x, y);
    if (best === undefined || room > best.room) best = { room, x, y };
  }
  return best === undefined ? [cx, cy] : [best.x, best.y];
}

/** A nice round scale-bar length in metres for roughly `target` metres. */
function roundLength(target: number): number {
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 5, 10].find((s) => s * magnitude >= target) ?? 10;
  return (step === 10 ? 5 : step) * magnitude;
}

export function renderNeighbourMap({ title, subtitle, focus, neighbours, attribution, marker }: MapInput): string {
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
  const scale = Math.min((MAP.right - MAP.left) / (maxE - minE), (MAP.bottom - MAP.top) / (maxN - minN));
  const offsetX = MAP.left + ((MAP.right - MAP.left) - (maxE - minE) * scale) / 2;
  const offsetY = MAP.top + ((MAP.bottom - MAP.top) - (maxN - minN) * scale) / 2;
  const x = (e: number) => offsetX + (e - minE) * scale;
  const y = (nn: number) => offsetY + (maxN - nn) * scale; // north is up

  const path = (outline: Outline) =>
    polygons(outline)
      .flatMap((polygon) => polygon.map((ring) => `M${ring.map(([e, nn]) => `${n(x(e!))} ${n(y(nn!))}`).join("L")}Z`))
      .join("");

  const shapes = areas.map((area, i) => {
    const style = i === areas.length - 1 ? STYLE.focus : STYLE.neighbour;
    const width = i === areas.length - 1 ? 3 : 1.2;
    const shape = `<path d="${path(area.outline)}" fill="${style.fill}" stroke="${style.stroke}" stroke-width="${width}" stroke-linejoin="round" fill-rule="evenodd"/>`;
    return area.href === undefined ? shape : `<a href="${escape(area.href)}" aria-label="${escape(area.name)}">${shape}</a>`;
  });

  const labels = areas.map((area, i) => {
    const [e, nn] = labelPoint(area.outline);
    const weight = i === areas.length - 1 ? 700 : 400;
    return `<text x="${n(x(e))}" y="${n(y(nn))}" text-anchor="middle" pointer-events="none" font-size="13" font-weight="${weight}" fill="${STYLE.text}">${escape(area.name)}</text>`;
  });

  const dot = marker
    ? [
        `<circle cx="${n(x(marker.position[0]))}" cy="${n(y(marker.position[1]))}" r="6" fill="${STYLE.text}" stroke="${STYLE.background}" stroke-width="2"/>`,
        `<text x="${n(x(marker.position[0]))}" y="${n(y(marker.position[1]) - 12)}" text-anchor="middle" font-size="13" font-weight="700" fill="${STYLE.text}">${escape(marker.label)}</text>`,
      ]
    : [];

  const bar = roundLength(((MAP.right - MAP.left) / scale) / 5);
  const barX = MAP.left, barY = MAP.bottom + 22;
  const barLabel = bar >= 1000 ? `${bar / 1000} km` : `${bar} m`;
  const footer = attribution.map(
    (line, i) => `<text x="${SIZE - 24}" y="${barY + 14 + i * 13}" text-anchor="end" font-size="10" fill="${STYLE.muted}">${escape(line)}</text>`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" font-family="${STYLE.font}">`,
    `<rect width="${SIZE}" height="${SIZE}" fill="${STYLE.background}"/>`,
    `<text x="24" y="38" font-size="22" font-weight="700" fill="${STYLE.text}">${escape(title)}</text>`,
    `<text x="24" y="58" font-size="13" fill="${STYLE.muted}">${escape(subtitle)}</text>`,
    ...shapes,
    ...labels,
    ...dot,
    `<path d="M${n(barX)} ${n(barY)}h${n(bar * scale)}" stroke="${STYLE.text}" stroke-width="2"/>`,
    `<text x="${n(barX)}" y="${n(barY + 16)}" font-size="11" fill="${STYLE.text}">${barLabel}</text>`,
    ...footer,
    `</svg>`,
    "",
  ].join("\n");
}
