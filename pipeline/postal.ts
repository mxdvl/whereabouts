/**
 * Postal outlines: derived, approximate shapes for postcode sectors, districts and areas, because
 * Royal Mail publishes none (GLOSSARY.md "Postal outline").
 *
 * 1. Every live postcode sits in exactly one Output Area (NSPL says which), so each OA is given to the
 *    sector holding the most of its postcodes (its majority sector; ties go to the alphabetically first).
 * 2. The OAs of a sector are dissolved into its shape, those of a district's sectors into the district,
 *    those of an area's districts into the area, and all of them into the land. `tieredTopology`
 *    (shared with the administrative topology) joins them along shared arcs and classifies the rings, so
 *    no slivers, and every level is made of the same arcs: a district's edge is literally the outer
 *    edge of its sectors and the land edge is the union's.
 * 3. The arcs are simplified and quantised once and every point tagged by map scale (tier): the area
 *    map, the district map and the sector map each draw all their levels at one tier.
 *
 * The postal slice has its own topology: OAs and wards do not share arcs (GLOSSARY.md), so they cannot
 * be merged into the administrative one. Nothing here touches the network: the OA boundaries come from
 * the cache, filled by the explicit `oa` step.
 */
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Topology } from "topojson-specification";
import { packFile } from "./pack.ts";
import { topology } from "topojson-server";
import { z } from "zod";
import { type Cached, OFFLINE } from "./cache.ts";
import { count, query, sqlIdentifier, sqlString, withDuckDB } from "./duckdb.ts";
import { OA_NDJSON, fetchOutputAreas } from "./oa.ts";
import { area } from "./geometry.ts";
import { DATA_DIR } from "./paths.ts";
import { NSPL_CSV } from "./nspl.ts";
import type { Feature } from "./geo.ts";
import { type Level, type TierParams, tieredTopology } from "./tiered-topology.ts";
import { topologyFile } from "./topology.ts";
import { decodeGeometry, packedFromJson } from "../src/arcs.ts";
import { POSTAL_TIER_OF } from "../src/postal-map.ts";

export const POSTAL_FILE = join(DATA_DIR, "postal.topo.json");

export type PostalLevel = "sectors" | "districts" | "areas";
export const POSTAL_LEVELS = ["sectors", "districts", "areas"] as const satisfies readonly PostalLevel[];

/**
 * One simplification and quantisation for every level, in BNG metres.
 * - `tiers`: triangle areas in m² for the area, district and sector maps. Arcs lose points whose
 *   triangle covers less than the last (2,000 m² keeps the Output Area detail a sector needs);
 *   coarser maps keep only the points tagged with their tier (src/tiers.ts).
 * - `quantization`: coordinates are snapped to a grid of this many cells along the longer side
 *   (about 7 m per cell), the same for every level.
 */
export const POSTAL_PARAMS = { tiers: [200_000, 20_000, 2_000], quantization: 1e5 } as const satisfies TierParams;

/** A live postcode unit and the Output Area it falls in. */
export type OaPostcode = Readonly<{ postcode: string; oa: string }>;

export const sectorOf = (postcode: string): string => postcode.slice(0, -2);
export const districtOf = (sector: string): string => sector.slice(0, sector.indexOf(" "));
export const areaOf = (district: string): string => /^[A-Z]+/.exec(district)![0];

/**
 * Each Output Area's majority sector: the sector with the most of its postcodes, ties to the
 * alphabetically first. Throws on a postcode with no OA (the guarantee is that every one has one).
 */
export function majoritySectors(rows: Iterable<OaPostcode>): ReadonlyMap<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const { postcode, oa } of rows) {
    if (oa === "") throw new Error(`Postcode ${postcode} has no Output Area`);
    const sectors = counts.get(oa) ?? counts.set(oa, new Map()).get(oa)!;
    const sector = sectorOf(postcode);
    sectors.set(sector, (sectors.get(sector) ?? 0) + 1);
  }
  return new Map([...counts].toSorted(([a], [b]) => a.localeCompare(b, "en")).map(([oa, sectors]) => {
    const [best] = [...sectors].toSorted(([a, x], [b, y]) => y - x || a.localeCompare(b, "en"));
    return [oa, best![0]] as const;
  }));
}

/** The levels dissolved from Output Areas: sectors, districts, areas and the land (one shape, `land`). */
export function postalLevels(assignment: ReadonlyMap<string, string>): readonly Level[] {
  const sector = (oa: Readonly<Record<string, unknown>>) => assignment.get(String(oa["code"]));
  const through = (oa: Readonly<Record<string, unknown>>, to: (sector: string) => string) => {
    const code = sector(oa);
    return code === undefined ? undefined : to(code);
  };
  return [
    { name: "sectors", groupOf: sector, parentOf: districtOf },
    { name: "districts", groupOf: (oa) => through(oa, districtOf), parentOf: areaOf },
    { name: "areas", groupOf: (oa) => through(oa, (s) => areaOf(districtOf(s))) },
    { name: "land", groupOf: (oa) => through(oa, () => "land") },
  ];
}

/** The one tiered topology of the postal slice: `sectors`, `districts`, `areas` and `land` over the same arcs. */
export function buildPostalTopology(oas: readonly Feature[], assignment: ReadonlyMap<string, string>, params: TierParams = POSTAL_PARAMS): Topology {
  const full = topology({ oas: { type: "FeatureCollection", features: [...oas] } } as never) as unknown as Topology;
  // `params` travel with the topology (a foreign member, as in the file): the tiers are how the arcs are decoded.
  return { ...tieredTopology(full, "oas", postalLevels(assignment), params, { keepFinest: false, keepBends: true }), params } as unknown as Topology;
}

/**
 * The ground an Output Area covers, by winding: the source winds outer rings clockwise and holes the
 * other way, but the ArcGIS conversion sometimes leaves a hole as a polygon of its own, which a
 * per-polygon area would add instead of subtract. `dissolve` classifies rings by winding too.
 */
export function groundArea(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.flat().reduce((total, ring) => total - ring.slice(1).reduce((s, [x1, y1], i) => s + (ring[i]![0]! * y1! - x1! * ring[i]![1]!), 0) / 2, 0);
}

type Shaped = Readonly<{ type: string; arcs?: unknown; properties?: unknown }>;
const shapesOf = (built: Topology, name: string): readonly Shaped[] => (built.objects[name] as unknown as { geometries: Shaped[] }).geometries;
const codeOf = (shape: Shaped): string => (shape.properties as { code: string }).code;

/** Which levels a map at each tier draws (src/postal-map.ts): its subject's level and its children, parent, siblings and the land. */
export const DRAWN_AT: Readonly<Record<number, readonly PostalLevel[]>> = {
  [POSTAL_TIER_OF.area]: ["areas", "districts"],
  [POSTAL_TIER_OF.district]: ["areas", "districts", "sectors"],
  [POSTAL_TIER_OF.sector]: ["districts", "sectors"],
};

/** Per tier, how far the land may be from the ground the Output Areas cover, as a fraction (the coast loses its small wiggles). */
export const COVER_TOLERANCE: readonly number[] = [0.01, 0.003, 0.001];

/**
 * What must hold at every tier of the built topology, decoded as the runtime does: every assigned OA has a
 * boundary and the other way round; no shape drawn at a tier is empty; each level covers exactly the
 * land (they share its arcs); and the land covers the ground of the OAs, within a tolerance that
 * grows with the map scale.
 */
export function checkPostal(oas: readonly Feature[], assignment: ReadonlyMap<string, string>, built: Topology): void {
  const problems: string[] = [];
  const codes = new Set(oas.map((oa) => String(oa.properties["code"])));
  for (const oa of assignment.keys()) if (!codes.has(oa)) problems.push(`Output Area ${oa} has postcodes but no boundary`);
  const unassigned = [...codes].filter((oa) => !assignment.has(oa));
  if (unassigned.length > 0 && unassigned.length / codes.size > 0.001) problems.push(`${unassigned.length} Output Areas have no postcodes`);
  const covered = oas.filter((oa) => assignment.has(String(oa.properties["code"]))).reduce((sum, oa) => sum + groundArea(oa.geometry as unknown as GeoJSON.Polygon | GeoJSON.MultiPolygon), 0);
  const packed = packedFromJson(built);
  const near = (a: number, b: number, by: number) => Math.abs(a - b) <= by * Math.max(a, b);
  const decoded = (name: string, tier: number) => shapesOf(built, name).map((shape) => ({ code: codeOf(shape), area: area(decodeGeometry(packed, shape as never, tier)) }));
  POSTAL_PARAMS.tiers.forEach((_, tier) => {
    const [land] = decoded("land", tier);
    if (land === undefined || land.area <= 0) return void problems.push(`tier ${tier}: no land`);
    if (!near(land.area, covered, COVER_TOLERANCE[tier]!)) problems.push(`tier ${tier}: the land covers ${land.area.toFixed(0)} m² but the Output Areas cover ${covered.toFixed(0)} m²`);
    for (const level of POSTAL_LEVELS) {
      const shapes = decoded(level, tier);
      const total = shapes.reduce((sum, s) => sum + s.area, 0);
      if (!near(total, land.area, 1e-6)) problems.push(`tier ${tier}: ${level} cover ${total.toFixed(0)} m² but the land covers ${land.area.toFixed(0)} m²`);
      if (DRAWN_AT[tier]!.includes(level)) for (const s of shapes) if (s.area <= 0) problems.push(`tier ${tier}: ${level} ${s.code} has no area`);
    }
  });
  if (problems.length > 0) throw new Error(`Postal outlines failed checks:\n- ${problems.slice(0, 20).join("\n- ")}`);
}

/**
 * Edges are shared, not merely close: each district's arcs are exactly the arcs of its sectors that
 * no other arc of the sectors uses, whichever way round (the same, for areas from districts, and the land from the areas).
 * Returns what is wrong, empty when the topology holds.
 */
export function sharedEdgeProblems(built: Topology): readonly string[] {
  const problems: string[] = [];
  /** An arc that quantising shrank to a point draws nothing, and which of two shapes keeps it is of no consequence. */
  const points = new Set((built.arcs as unknown as number[][][]).flatMap((arc, k) => (arc.slice(1).every(([dx, dy]) => dx === 0 && dy === 0) ? [k] : [])));
  const arcsOf = (shape: Shaped): number[] => (shape.arcs as number[][][]).flat(2).filter((arc) => !points.has(arc < 0 ? ~arc : arc));
  /**
   * The arcs the children use once, whichever way round: the parent's edge. As `mergeArcs` decides it, by how often an arc
   * is used and not by direction: where two Output Areas overlap they run an arc the same way, and an area with a needle in
   * it runs one both ways itself; either way the edge is inside whatever holds it.
   */
  const outer = (children: readonly Shaped[]): number[] => {
    const uses = new Map<number, number>();
    const all = children.flatMap(arcsOf);
    for (const arc of all) uses.set(arc < 0 ? ~arc : arc, (uses.get(arc < 0 ? ~arc : arc) ?? 0) + 1);
    return all.filter((arc) => uses.get(arc < 0 ? ~arc : arc) === 1).toSorted((a, b) => a - b);
  };
  const parents: readonly (readonly [parent: string, child: string, parentOf: (child: Shaped) => string])[] = [
    ["districts", "sectors", (s) => (s.properties as { parent: string }).parent],
    ["areas", "districts", (s) => (s.properties as { parent: string }).parent],
    ["land", "areas", () => "land"],
  ];
  for (const [parent, child, parentOf] of parents) {
    const children = Map.groupBy(shapesOf(built, child), parentOf);
    const shapes = shapesOf(built, parent);
    for (const shape of shapes) {
      const own = arcsOf(shape).toSorted((a, b) => a - b);
      const expected = outer(children.get(codeOf(shape)) ?? []);
      if (own.length !== expected.length || own.some((arc, i) => arc !== expected[i])) problems.push(`${parent} ${codeOf(shape)} is not made of the outer arcs of its ${child}`);
    }
    if (children.size !== shapes.length) problems.push(`${child} belong to ${children.size} ${parent}, there are ${shapes.length}`);
  }
  return problems;
}

/** Live postcodes with their OA from the cached NSPL (England and Wales only). */
export async function readOaPostcodes(csv: string): Promise<readonly OaPostcode[]> {
  return withDuckDB(async (db) => {
    const source = `read_csv(${sqlString(csv)}, all_varchar=true)`;
    const names = (await query(db, z.object({ column_name: z.string() }), `describe select * from ${source}`)).map((h) => h.column_name);
    const find = (pattern: RegExp, what: string) => {
      const matches = names.filter((name) => pattern.test(name));
      if (matches.length !== 1) throw new Error(`Expected one ${what} column, found [${matches}]`);
      return sqlIdentifier(matches[0]!);
    };
    const [postcode, terminated, oa, country] = [find(/^pcds$/, "postcode"), find(/^doterm$/, "termination"), find(/^oa21cd$/, "Output Area"), find(/^ctry\d\dcd$/, "country")];
    const where = `(${terminated} is null or ${terminated} = '') and ${country} in ('E92000001', 'W92000004')`;
    const missing = await count(db, `select count(*) as n from ${source} where ${where} and (${oa} is null or ${oa} = '')`);
    if (missing > 0) throw new Error(`${missing} live postcodes have no Output Area`);
    return query(db, z.object({ postcode: z.string(), oa: z.string() }), `select ${postcode} as postcode, ${oa} as oa from ${source} where ${where}`);
  });
}

/** Read the cached OA boundaries and NSPL, check, and write `data/postal.topo.json` and its packed files. Offline: a missing input is an error naming the step to run. */
export async function buildPostal(): Promise<Cached> {
  const boundaries = await fetchOutputAreas(OFFLINE);
  const oas = readFileSync(OA_NDJSON, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Feature);
  const assignment = majoritySectors(await readOaPostcodes(NSPL_CSV));
  const built = buildPostalTopology(oas, assignment);
  checkPostal(oas, assignment, built);
  const edges = sharedEdgeProblems(built);
  if (edges.length > 0) throw new Error(`Postal edges are not shared:\n- ${edges.slice(0, 20).join("\n- ")}`);
  await mkdir(DATA_DIR, { recursive: true });
  const text = topologyFile(built, { vintage: "2021", source: `${boundaries.meta.service}, assigned by majority postcode sector and dissolved`, params: (built as unknown as { params: TierParams }).params });
  await writeFile(POSTAL_FILE, text);
  await packFile(POSTAL_FILE);
  for (const name of [...POSTAL_LEVELS, "land"]) console.log(`postal: ${shapesOf(built, name).length} ${name}`);
  console.log(`postal: ${built.arcs.length} arcs, ${(Buffer.byteLength(text) / 1e6).toFixed(1)} MB`);
  return { path: POSTAL_FILE, meta: { ...boundaries.meta, bytes: Buffer.byteLength(text), service: "dissolved from Output Areas by majority sector" }, fetched: true };
}
