import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Topology } from "topojson-specification";
import { packFile } from "./pack.ts";
import { neighbors } from "topojson-client";
import { topology } from "topojson-server";
import type { Geometry } from "./geo.ts";
import { type Cached, OFFLINE } from "./cache.ts";
import { boundaryAttribution } from "./attribution.ts";
import { ADMINISTRATIVE, filesOf } from "../src/data-files.ts";
import { DATA_DIR } from "./paths.ts";
import { type Level, type TierParams, tieredTopology } from "./tiered-topology.ts";
import { fetchWards } from "./wards.ts";
import type { WardCode } from "../src/codes.ts";
import { type Ward, WardProperties } from "../src/ward.ts";
import { YearMonthCodec } from "../src/temporal.ts";

/**
 * One simplification and quantisation for every level, in BNG metres.
 * - `tiers`: triangle areas in m² for the nation, region, authority and ward maps. Arcs lose points
 *   whose triangle covers less than the last (400 m² keeps ward shapes recognisable and cuts 8.1M
 *   points to 0.9M); coarser maps keep only the points tagged with their tier (src/tiers.ts).
 * - `quantization`: coordinates are snapped to a grid of this many cells along the longer side of
 *   England and Wales (about 7 m per cell), the same for every level.
 */
export const PARAMS = { tiers: [1_000_000, 300_000, 100_000, 400], quantization: 1e5 } as const satisfies TierParams;
/** Tier of the ward maps: all points. */
export const WARD_TIER = PARAMS.tiers.length - 1;

export type WardFeature = Readonly<{
  type: "Feature";
  properties: WardProperties;
  geometry: Geometry;
}>;

type StoredGeometry = { type: string; properties: Ward };

/** The one place we look inside the library's loosely typed `objects`. */
const geometriesOf = (built: Topology): StoredGeometry[] =>
  (built.objects["wards"] as unknown as { geometries: StoredGeometry[] }).geometries;

export const TOPOLOGY_FILE = join(DATA_DIR, filesOf(ADMINISTRATIVE).topology);

/**
 * Read the cached ward features. Geometry was validated when it was fetched, so
 * here only the properties are parsed again (the geometry is ~270 MB of numbers).
 */
export async function readWardFeatures(path: string): Promise<readonly WardFeature[]> {
  const features: WardFeature[] = [];
  for await (const line of createInterface({ input: createReadStream(path) })) {
    const raw = JSON.parse(line) as { properties: unknown; geometry: Geometry };
    features.push({ type: "Feature", properties: WardProperties.parse(raw.properties), geometry: raw.geometry });
  }
  return features;
}

/**
 * Wards -> shared-arc topology with the `levels` dissolved from them (authorities, regions and
 * nations), with neighbours computed from shared arcs *before* simplification, then simplified,
 * quantised and tagged by tier.
 *
 * Neighbour = shares a boundary of non-zero length (GLOSSARY.md); two wards
 * meeting at a single point share no arc.
 */
export function buildWardTopology(features: readonly WardFeature[], levels: readonly Level[] = [], params: TierParams = PARAMS): Topology {
  const full: Topology = topology({ wards: { type: "FeatureCollection", features: [...features] } as never });
  const geometries = geometriesOf(full);

  const codes = geometries.map((geometry) => geometry.properties.code);
  const shared = neighbors(geometries as never);
  geometries.forEach((geometry, i) => {
    // A ward with an enclave shares an arc with itself; that is not a neighbour.
    const names = shared[i]!.filter((j) => j !== i).map((j) => codes[j]!).toSorted();
    geometry.properties = { ...geometry.properties, neighbours: names };
  });

  return tieredTopology(full, "wards", levels, params);
}

/** Things that must hold for the built topology; throws listing every failure. */
export function checkWardTopology(built: Topology, expected: number): readonly WardCode[] {
  const geometries = geometriesOf(built);
  const problems: string[] = [];
  const byCode = new Map(geometries.map((g) => [g.properties.code, g.properties]));

  if (geometries.length !== expected) problems.push(`expected ${expected} wards, built ${geometries.length}`);
  if (byCode.size !== geometries.length) problems.push("duplicate ward codes");

  for (const { code, neighbours } of byCode.values()) {
    for (const other of neighbours) {
      if (!byCode.get(other)?.neighbours.includes(code)) problems.push(`${code} -> ${other} is not symmetric`);
    }
  }
  const empty = geometries.filter((g) => g.type !== "Polygon" && g.type !== "MultiPolygon");
  if (empty.length > 0) problems.push(`${empty.length} wards lost their geometry`);

  if (problems.length > 0) throw new Error(`Ward topology failed checks:\n- ${problems.slice(0, 20).join("\n- ")}`);
  return [...byCode.values()].filter((p) => p.neighbours.length === 0).map((p) => p.code);
}

/** What the administrative levels need of the postcode manifest. */
export type Hierarchy = Readonly<{
  /** Authority code -> its region, or its nation for Wales (which has no regions). */
  authorities: Readonly<Record<string, string>>;
  regions: Readonly<Record<string, string>>;
  nations: Readonly<Record<string, string>>;
}>;

/** Authorities, regions and nations, grouped from each ward's authority. Throws on an unknown authority. */
export function administrativeLevels({ authorities, regions, nations }: Hierarchy): readonly Level[] {
  const nationOf = (code: string): string => {
    const nation = Object.keys(nations).find((c) => c[0] === code[0]);
    if (nation === undefined) throw new Error(`No nation for code ${code}`);
    return nation;
  };
  const authorityOf = (lad: string): string => {
    if (!(lad in authorities)) throw new Error(`Authority ${lad} is not in the postcode manifest`);
    return lad;
  };
  return [
    { name: "authorities", groupOf: (ward) => authorityOf(String(ward["lad"])), parentOf: (code) => authorities[code] },
    { name: "regions", groupOf: (ward) => { const region = authorities[authorityOf(String(ward["lad"]))]!; return region in regions ? region : undefined; }, parentOf: nationOf },
    { name: "nations", groupOf: (ward) => nationOf(String(ward["lad"])) },
  ];
}

/** Every manifest authority, region and nation must have been built with a real shape. */
export function checkLevels(built: Topology, { authorities, regions, nations }: Hierarchy): void {
  const codesOf = (name: string) => new Set((built.objects[name] as unknown as { geometries: { properties: { code: string } }[] }).geometries.map((g) => g.properties.code));
  const problems = [["authorities", authorities], ["regions", regions], ["nations", nations]].flatMap(([name, expected]) => {
    const have = codesOf(name as string);
    return Object.keys(expected as object).filter((code) => !have.has(code)).map((code) => `${name} ${code} is missing`);
  });
  if (problems.length > 0) throw new Error(`Levels failed checks:\n- ${problems.slice(0, 20).join("\n- ")}`);
}

const indent = (text: string, by: string) => `${by}${text}`;

/**
 * One geometry per line and one arc per line, so a boundary change is a
 * one-line diff. Foreign members (vintage, attribution, params) are allowed by
 * the TopoJSON spec and ignored by topojson-client.
 */
export function topologyFile(built: Topology, header: Readonly<Record<string, unknown>>): string {
  const { transform, arcs } = built;
  const objects = Object.entries(built.objects).map(([name, object]) => {
    const geometries = (object as unknown as { geometries: unknown[] }).geometries.map((g) => indent(JSON.stringify(g), "      "));
    return `    ${JSON.stringify(name)}: {"type": "GeometryCollection", "geometries": [\n${geometries.join(",\n")}\n    ]}`;
  });
  const head = Object.entries(header).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return [
    "{",
    `  "type": "Topology",`,
    `${head.join(",\n")},`,
    `  "transform": ${JSON.stringify(transform)},`,
    `  "objects": {`,
    objects.join(",\n"),
    "  },",
    `  "arcs": [`,
    arcs.map((arc) => indent(JSON.stringify(arc), "    ")).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n");
}

/** Build `data/england-wales.topo.json` from the cached ward features and the postcode manifest. Offline. */
export async function buildWards(): Promise<Cached> {
  const cache = await fetchWards(OFFLINE);
  const { meta } = cache;
  const features = await readWardFeatures(cache.path);
  const manifest = JSON.parse(await readFile(join(DATA_DIR, "postcodes", "manifest.json"), "utf8")) as Record<string, Record<string, string>>;
  const hierarchy: Hierarchy = { authorities: manifest["authorities"]!, regions: manifest["regions"]!, nations: manifest["nations"]! };
  const built = buildWardTopology(features, administrativeLevels(hierarchy));
  const islands = checkWardTopology(built, features.length);
  checkLevels(built, hierarchy);
  console.log(`wards: ${features.length}, with no neighbours: ${islands.join(", ") || "none"}`);

  const vintage = YearMonthCodec.encode(Temporal.PlainYearMonth.from({ year: meta.year, month: meta.month }));
  await mkdir(DATA_DIR, { recursive: true });
  const text = topologyFile(built, {
    vintage,
    source: meta.service,
    attribution: boundaryAttribution(meta.year),
    params: PARAMS,
  });
  await writeFile(TOPOLOGY_FILE, text);
  await packFile(TOPOLOGY_FILE);
  return { path: TOPOLOGY_FILE, meta: { ...meta, bytes: Buffer.byteLength(text) }, fetched: true };
}
