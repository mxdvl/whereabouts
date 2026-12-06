/**
 * Outlines of local authorities, regions and nations, dissolved from the ward boundaries we
 * already ship (`data/wards.topojson`) so no new boundary data is fetched. Offline.
 *
 * Grouping: a ward belongs to its authority (`lad`); an authority to its region (from the
 * postcode manifest) or, in Wales, which has no regions, to its nation (GLOSSARY.md); a region
 * to the nation its code starts with. `merge` joins the wards along their shared arcs, so
 * the dissolved shape has no slivers; then each level is simplified on its own, because a
 * nation page needs about a kilometre of detail and an authority page about a hundred metres.
 *
 * Why precomputed and not dissolved on request: the merge itself is cheap (all 318 authorities
 * in about 60 ms, a nation in about 25 ms), but its result keeps ward-level detail, about 900,000
 * points for the nations: megabytes of SVG. The cost is in drawing it, so it is simplified once, here.
 */
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Topology } from "topojson-specification";
import { feature, merge, quantize } from "topojson-client";
import { topology } from "topojson-server";
import { planarTriangleArea, presimplify, simplify } from "topojson-simplify";
import type { Cached } from "./cache.ts";
import { DATA_DIR } from "./paths.ts";

export const OUTLINES_DIR = join(DATA_DIR, "outlines");

export type OutlineLevel = "nations" | "regions" | "authorities";
export const OUTLINE_LEVELS = ["nations", "regions", "authorities"] as const satisfies readonly OutlineLevel[];

/**
 * Per level, in BNG metres: arcs lose points whose triangle covers less than `minWeight` m², and
 * coordinates snap to a grid of `quantization` cells along the longer side of England and Wales.
 * Measured: nation 1 km² (4.5k points), region 0.3 km² (9k), authority 0.1 km² (31k).
 */
export const OUTLINE_PARAMS = {
  nations: { minWeight: 1_000_000, quantization: 5e3 },
  regions: { minWeight: 300_000, quantization: 1e4 },
  authorities: { minWeight: 100_000, quantization: 3e4 },
} as const satisfies Record<OutlineLevel, Readonly<{ minWeight: number; quantization: number }>>;

/** What the dissolving needs of the ward topology and the postcode manifest. */
export type OutlineInput = Readonly<{
  wards: Topology;
  /** Authority code -> its region, or its nation for Wales. */
  authorities: Readonly<Record<string, string>>;
  regions: Readonly<Record<string, string>>;
  nations: Readonly<Record<string, string>>;
}>;

type Group = Readonly<{ code: string; parent?: string; geometries: readonly unknown[] }>;
type Shaped = { type: "Feature"; properties: { code: string; parent?: string }; geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon };

const wardGeometries = (wards: Topology): readonly { properties: { lad: string } }[] =>
  (wards.objects["wards"] as unknown as { geometries: { properties: { lad: string } }[] }).geometries;

function groupBy(items: readonly { properties: { lad: string } }[], key: (item: { properties: { lad: string } }) => string): readonly [string, readonly unknown[]][] {
  const groups = new Map<string, unknown[]>();
  for (const item of items) (groups.get(key(item)) ?? groups.set(key(item), []).get(key(item))!).push(item);
  return [...groups].toSorted(([a], [b]) => a.localeCompare(b, "en"));
}

type StoredGeometry = { type: string; arcs: unknown[]; properties: { lad: string } };

/**
 * The ward geometries without their degenerate parts. Simplifying the wards collapsed some
 * tiny islands to a line or a point (a ring of zero area), and `merge` takes such a ring for a
 * hole, which turns a whole authority inside out. Dropping them loses no ground.
 */
function solid(wards: Topology): readonly StoredGeometry[] {
  const hasArea = (arcs: unknown): boolean => {
    const { geometry } = feature(wards, { type: "Polygon", arcs } as never) as unknown as { geometry: GeoJSON.Polygon };
    return area(geometry) > 0;
  };
  return (wards.objects["wards"] as unknown as { geometries: StoredGeometry[] }).geometries.map((g) => {
    const polygons = g.type === "Polygon" ? [g.arcs] : g.arcs;
    const kept = polygons.filter(hasArea);
    return { ...g, type: "MultiPolygon", arcs: kept };
  });
}

const nationOf = (code: string): string => code[0]!;

/** The full-detail dissolved shapes of each level, with each one's parent. Throws if a ward's authority has no parent. */
export function dissolve(input: OutlineInput): Readonly<Record<OutlineLevel, readonly Shaped[]>> {
  const { wards, authorities, regions, nations } = input;
  const nationCode = (prefix: string): string => {
    const code = Object.keys(nations).find((c) => c[0] === prefix);
    if (code === undefined) throw new Error(`No nation for code prefix ${prefix}`);
    return code;
  };
  const geometries = solid(wards);
  const shape = ({ code, parent, geometries: members }: Group): Shaped => ({
    type: "Feature",
    properties: { code, ...(parent === undefined ? {} : { parent }) },
    geometry: merge(wards, members as never) as Shaped["geometry"],
  });

  const byAuthority = groupBy(geometries, (g) => g.properties.lad);
  const authorityShapes = byAuthority.map(([code, members]) => {
    const parent = authorities[code];
    if (parent === undefined) throw new Error(`Authority ${code} is not in the postcode manifest`);
    return shape({ code, parent, geometries: members });
  });
  const byRegion = groupBy(geometries, (g) => authorities[g.properties.lad] ?? "").filter(([code]) => code in regions);
  const regionShapes = byRegion.map(([code, members]) => shape({ code, parent: nationCode(nationOf(code)), geometries: members }));
  const byNation = groupBy(geometries, (g) => nationCode(nationOf(g.properties.lad)));
  const nationShapes = byNation.map(([code, members]) => shape({ code, geometries: members }));
  return { nations: nationShapes, regions: regionShapes, authorities: authorityShapes };
}

/** One level, simplified and quantised into a topology of its own. */
export function simplified(level: OutlineLevel, shapes: readonly Shaped[]): Topology {
  const { minWeight, quantization } = OUTLINE_PARAMS[level];
  const built = topology({ [level]: { type: "FeatureCollection", features: [...shapes] } } as never);
  return quantize(simplify(presimplify(built as never, planarTriangleArea), minWeight) as never, quantization) as unknown as Topology;
}

/** Shoelace area of the rings of a polygon geometry (holes subtract), in m². */
export function area(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const ring = (r: readonly (readonly number[])[]) => Math.abs(r.slice(1).reduce((s, [x1, y1], i) => s + (r[i]![0]! * y1! - x1! * r[i]![1]!), 0)) / 2;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce((total, [outer, ...holes]) => total + ring(outer!) - holes.reduce((h, hole) => h + ring(hole), 0), 0);
}

/**
 * What must hold, on the full-detail shapes: every authority, region and nation is present with
 * a real geometry, wards partition exactly into authorities, authorities into regions and Welsh
 * nations (by membership), and each level covers the same ground as the one below (by area).
 */
export function checkOutlines(input: OutlineInput, shapes: Readonly<Record<OutlineLevel, readonly Shaped[]>>): void {
  const problems: string[] = [];
  const wardCount = wardGeometries(input.wards).length;
  const lads = new Set(wardGeometries(input.wards).map((g) => g.properties.lad));
  const codes = (level: OutlineLevel) => new Set(shapes[level].map((s) => s.properties.code));

  for (const lad of lads) if (!codes("authorities").has(lad)) problems.push(`authority ${lad} is missing`);
  for (const code of Object.keys(input.authorities)) if (!lads.has(code)) problems.push(`manifest authority ${code} has no wards`);
  for (const code of Object.keys(input.regions)) if (!codes("regions").has(code)) problems.push(`region ${code} is missing`);
  for (const code of Object.keys(input.nations)) if (!codes("nations").has(code)) problems.push(`nation ${code} is missing`);
  for (const level of OUTLINE_LEVELS) {
    for (const { properties, geometry } of shapes[level]) {
      if (geometry.coordinates.length === 0 || area(geometry) <= 0) problems.push(`${level} ${properties.code} has no geometry`);
    }
  }
  const wardTotal = (shapes.authorities.length === lads.size ? wardGeometries(input.wards).length : -1);
  if (wardTotal !== wardCount) problems.push("wards do not partition into authorities");

  const total = (list: readonly Shaped[]) => list.reduce((sum, s) => sum + area(s.geometry), 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(a, b);
  // Regions and Welsh authorities (whose region is the nation) together cover exactly the nations.
  const welshAuthorities = shapes.authorities.filter((s) => !(s.properties.parent! in input.regions));
  if (!near(total(shapes.regions) + total(welshAuthorities), total(shapes.nations))) problems.push("regions and Wales do not cover the nations exactly");
  if (!near(total(shapes.authorities), total(shapes.nations))) problems.push("authorities do not cover the nations exactly");
  for (const region of shapes.regions) {
    const own = shapes.authorities.filter((s) => s.properties.parent === region.properties.code);
    if (own.length === 0 || !near(total(own), area(region.geometry))) problems.push(`authorities do not make up region ${region.properties.code}`);
  }
  if (problems.length > 0) throw new Error(`Outlines failed checks:\n- ${problems.slice(0, 20).join("\n- ")}`);
}

/** One geometry per line and one arc per line, so a change is a small diff. */
export function outlineFile(built: Topology, header: Readonly<Record<string, unknown>>, level: OutlineLevel): string {
  const geometries = (built.objects[level] as unknown as { geometries: unknown[] }).geometries.map((g) => `      ${JSON.stringify(g)}`);
  const head = Object.entries(header).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return [
    "{",
    `  "type": "Topology",`,
    `${head.join(",\n")},`,
    `  "transform": ${JSON.stringify(built.transform)},`,
    `  "objects": {"${level}": {"type": "GeometryCollection", "geometries": [`,
    geometries.join(",\n"),
    "  ]}},",
    `  "arcs": [`,
    built.arcs.map((arc) => `    ${JSON.stringify(arc)}`).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n");
}

/** Read the committed ward topology and the postcode manifest, check, and write `data/outlines/`. Offline. */
export async function buildOutlines(): Promise<Cached> {
  const wardsText = readFileSync(join(DATA_DIR, "wards.topojson"), "utf8");
  const wards = JSON.parse(wardsText) as Topology & { vintage: string; source: string; attribution: readonly string[] };
  const manifest = JSON.parse(readFileSync(join(DATA_DIR, "postcodes", "manifest.json"), "utf8")) as Record<string, Record<string, string>>;
  const input: OutlineInput = { wards, authorities: manifest["authorities"]!, regions: manifest["regions"]!, nations: manifest["nations"]! };

  const shapes = dissolve(input);
  checkOutlines(input, shapes);
  await mkdir(OUTLINES_DIR, { recursive: true });
  let bytes = 0;
  for (const level of OUTLINE_LEVELS) {
    const text = outlineFile(simplified(level, shapes[level]), { vintage: wards.vintage, source: `${wards.source}, dissolved`, attribution: wards.attribution, params: OUTLINE_PARAMS[level] }, level);
    await writeFile(join(OUTLINES_DIR, `${level}.topojson`), text);
    bytes += Buffer.byteLength(text);
    console.log(`outlines: ${level} ${shapes[level].length} shapes, ${(Buffer.byteLength(text) / 1e3).toFixed(0)} KB`);
  }
  const { year, month } = Temporal.PlainYearMonth.from(wards.vintage);
  return { path: OUTLINES_DIR, meta: { source: "data/wards.topojson", service: "dissolved from data/wards.topojson", year, month, fetchedAt: Temporal.Now.instant(), bytes }, fetched: true };
}
