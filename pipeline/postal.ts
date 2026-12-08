/**
 * Postal outlines: derived, approximate shapes for postcode sectors, districts and areas, because
 * Royal Mail publishes none (GLOSSARY.md "Postal outline").
 *
 * 1. Every live postcode sits in exactly one Output Area (NSPL says which), so each OA is given to the
 *    sector holding the most of its postcodes (its majority sector; ties go to the alphabetically first).
 * 2. The OAs of a sector are dissolved into its shape, those of a district's sectors into the district,
 *    those of an area's districts into the area. `dissolve` (shared with the tiered topology) joins them along shared arcs and classifies the rings, so no slivers.
 * 3. Each level is simplified and quantised into a topology of its own.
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
import { feature, quantize } from "topojson-client";
import { topology } from "topojson-server";
import { planarTriangleArea, presimplify, simplify } from "topojson-simplify";
import { z } from "zod";
import { type Cached, OFFLINE } from "./cache.ts";
import { count, query, sqlIdentifier, sqlString, withDuckDB } from "./duckdb.ts";
import { OA_NDJSON, fetchOutputAreas } from "./oa.ts";
import { area, outlineFile } from "./geometry.ts";
import { DATA_DIR } from "./paths.ts";
import { NSPL_CSV } from "./nspl.ts";
import type { Feature } from "./geo.ts";
import { dissolve, solid, type Stored } from "./tiered-topology.ts";

export const POSTAL_DIR = join(DATA_DIR, "postal");

export type PostalLevel = "sectors" | "districts" | "areas";
export const POSTAL_LEVELS = ["sectors", "districts", "areas"] as const satisfies readonly PostalLevel[];

/** Per level, in BNG metres: arcs lose points whose triangle covers less than `minWeight` m². */
export const POSTAL_PARAMS = {
  sectors: { minWeight: 2_000, quantization: 1e5 },
  districts: { minWeight: 20_000, quantization: 5e4 },
  areas: { minWeight: 200_000, quantization: 2e4 },
} as const satisfies Record<PostalLevel, Readonly<{ minWeight: number; quantization: number }>>;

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

type Shaped = { type: "Feature"; properties: { code: string; parent?: string }; geometry: GeoJSON.MultiPolygon | GeoJSON.Polygon };
type OaGeometry = Stored & { properties: { code: string } };

/** The full-detail shapes of each level, each with its parent (a sector's district, a district's area). */
export function dissolvePostal(oas: readonly Feature[], assignment: ReadonlyMap<string, string>): Readonly<Record<PostalLevel, readonly Shaped[]>> {
  const built = topology({ oas: { type: "FeatureCollection", features: [...oas] } } as never);
  const geometries = (built.objects["oas"] as unknown as { geometries: OaGeometry[] }).geometries.map((g) => solid(built as never, g) as OaGeometry);
  const group = (key: (oa: string) => string | undefined): readonly [string, readonly OaGeometry[]][] => {
    const groups = new Map<string, OaGeometry[]>();
    for (const geometry of geometries) {
      const code = key(geometry.properties.code);
      if (code !== undefined) (groups.get(code) ?? groups.set(code, []).get(code)!).push(geometry);
    }
    return [...groups].toSorted(([a], [b]) => a.localeCompare(b, "en", { numeric: true }));
  };
  const sectorOfOa = (oa: string) => assignment.get(oa);
  const shape = (code: string, members: readonly OaGeometry[], parent?: string): Shaped => ({
    type: "Feature", properties: { code, ...(parent === undefined ? {} : { parent }) }, geometry: (feature(built as never, { ...dissolve(built as never, members), properties: {} } as never) as unknown as { geometry: Shaped["geometry"] }).geometry,
  });
  return {
    sectors: group(sectorOfOa).map(([code, members]) => shape(code, members, districtOf(code))),
    districts: group((oa) => { const s = sectorOfOa(oa); return s === undefined ? undefined : districtOf(s); }).map(([code, members]) => shape(code, members, areaOf(code))),
    areas: group((oa) => { const s = sectorOfOa(oa); return s === undefined ? undefined : areaOf(districtOf(s)); }).map(([code, members]) => shape(code, members)),
  };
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

/**
 * What must hold: every assigned OA has a boundary and the other way round, no level has an empty
 * shape, and each level covers exactly the ground of the OAs it was made from (by area).
 */
export function checkPostal(oas: readonly Feature[], assignment: ReadonlyMap<string, string>, shapes: Readonly<Record<PostalLevel, readonly Shaped[]>>): void {
  const problems: string[] = [];
  const codes = new Set(oas.map((oa) => String(oa.properties["code"])));
  for (const oa of assignment.keys()) if (!codes.has(oa)) problems.push(`Output Area ${oa} has postcodes but no boundary`);
  const unassigned = [...codes].filter((oa) => !assignment.has(oa));
  const covered = oas.filter((oa) => assignment.has(String(oa.properties["code"]))).reduce((sum, oa) => sum + groundArea(oa.geometry as unknown as GeoJSON.Polygon | GeoJSON.MultiPolygon), 0);
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(a, b);
  for (const level of POSTAL_LEVELS) {
    for (const { properties, geometry } of shapes[level]) if (geometry.coordinates.length === 0 || area(geometry) <= 0) problems.push(`${level} ${properties.code} has no geometry`);
    const total = shapes[level].reduce((sum, s) => sum + area(s.geometry), 0);
    if (!near(total, covered)) problems.push(`${level} cover ${total.toFixed(0)} m² but their Output Areas cover ${covered.toFixed(0)} m²`);
  }
  if (unassigned.length > 0 && unassigned.length / codes.size > 0.001) problems.push(`${unassigned.length} Output Areas have no postcodes`);
  if (problems.length > 0) throw new Error(`Postal outlines failed checks:\n- ${problems.slice(0, 20).join("\n- ")}`);
}

/** One level, simplified and quantised into a topology of its own. */
export function simplifiedPostal(level: PostalLevel, shapes: readonly Shaped[]): Topology {
  const { minWeight, quantization } = POSTAL_PARAMS[level];
  const built = topology({ [level]: { type: "FeatureCollection", features: [...shapes] } } as never);
  return quantize(simplify(presimplify(built as never, planarTriangleArea), minWeight) as never, quantization) as unknown as Topology;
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

/** Read the cached OA boundaries and NSPL, check, and write `data/postal/`. Offline: a missing input is an error naming the step to run. */
export async function buildPostal(): Promise<Cached> {
  const boundaries = await fetchOutputAreas(OFFLINE);
  const oas = readFileSync(OA_NDJSON, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line) as Feature);
  const assignment = majoritySectors(await readOaPostcodes(NSPL_CSV));
  const shapes = dissolvePostal(oas, assignment);
  checkPostal(oas, assignment, shapes);
  await mkdir(POSTAL_DIR, { recursive: true });
  let bytes = 0;
  for (const level of POSTAL_LEVELS) {
    const text = outlineFile(simplifiedPostal(level, shapes[level]), { vintage: "2021", source: `${boundaries.meta.service}, assigned by majority postcode sector and dissolved`, params: POSTAL_PARAMS[level] }, level);
    await writeFile(join(POSTAL_DIR, `${level}.topo.json`), text);
    await packFile(join(POSTAL_DIR, `${level}.topo.json`));
    bytes += Buffer.byteLength(text);
    console.log(`postal: ${level} ${shapes[level].length} shapes, ${(Buffer.byteLength(text) / 1e3).toFixed(0)} KB`);
  }
  return { path: POSTAL_DIR, meta: { ...boundaries.meta, bytes, service: "dissolved from Output Areas by majority sector" }, fetched: true };
}
