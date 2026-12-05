import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Topology } from "topojson-specification";
import { neighbors, quantize } from "topojson-client";
import { topology } from "topojson-server";
import { planarTriangleArea, presimplify, simplify } from "topojson-simplify";
import type { Geometry } from "./geo.ts";
import { type Cached, OFFLINE } from "./cache.ts";
import { boundaryAttribution } from "./attribution.ts";
import { DATA_DIR } from "./paths.ts";
import { fetchWards } from "./wards.ts";
import { WardCode } from "../src/codes.ts";
import { WardProperties } from "../src/ward.ts";
import { YearMonthCodec } from "../src/temporal.ts";

/**
 * Our own simplification and quantisation, in BNG metres.
 * - `minWeight`: arcs lose points whose triangle covers less than this many m².
 *   400 m² keeps ward shapes recognisable at map scale and cuts 8.1M points to 0.9M.
 * - `quantization`: coordinates are snapped to a grid of this many cells along the
 *   longer side of England and Wales (about 7 m per cell).
 */
export const PARAMS = { minWeight: 400, quantization: 1e5 } as const;
export type Params = Readonly<{ minWeight: number; quantization: number }>;

export type WardFeature = Readonly<{
  type: "Feature";
  properties: WardProperties;
  geometry: Geometry;
}>;

/** A ward as stored in the built topology: its properties plus its neighbours. */
export type StoredWard = WardProperties & { neighbours: readonly WardCode[] };
type StoredGeometry = { type: string; properties: StoredWard };

/** The one place we look inside the library's loosely typed `objects`. */
const geometriesOf = (built: Topology): StoredGeometry[] =>
  (built.objects["wards"] as unknown as { geometries: StoredGeometry[] }).geometries;

export const WARDS_TOPOJSON = join(DATA_DIR, "wards.topojson");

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
 * Wards -> shared-arc topology, with neighbours computed from shared arcs
 * *before* simplification, then simplified and quantised.
 *
 * Neighbour = shares a boundary of non-zero length (GLOSSARY.md); two wards
 * meeting at a single point share no arc.
 */
export function buildWardTopology(features: readonly WardFeature[], params: Params = PARAMS): Topology {
  const full: Topology = topology({ wards: { type: "FeatureCollection", features: [...features] } as never });
  const geometries = geometriesOf(full);

  const codes = geometries.map((geometry) => geometry.properties.code);
  const shared = neighbors(geometries as never);
  geometries.forEach((geometry, i) => {
    // A ward with an enclave shares an arc with itself; that is not a neighbour.
    const names = shared[i]!.filter((j) => j !== i).map((j) => codes[j]!).toSorted();
    geometry.properties = { ...geometry.properties, neighbours: names };
  });

  const simplified = simplify(presimplify(full as never, planarTriangleArea), params.minWeight);
  return quantize(simplified as never, params.quantization);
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

const indent = (text: string, by: string) => `${by}${text}`;

/**
 * One geometry per line and one arc per line, so a boundary change is a
 * one-line diff. Foreign members (vintage, attribution, params) are allowed by
 * the TopoJSON spec and ignored by topojson-client.
 */
export function wardTopologyFile(built: Topology, header: Readonly<Record<string, unknown>>): string {
  const { transform, arcs } = built;
  const geometries = geometriesOf(built).map((g) => indent(JSON.stringify(g), "      "));
  const head = Object.entries(header).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return [
    "{",
    `  "type": "Topology",`,
    `${head.join(",\n")},`,
    `  "transform": ${JSON.stringify(transform)},`,
    `  "objects": {"wards": {"type": "GeometryCollection", "geometries": [`,
    geometries.join(",\n"),
    "  ]}},",
    `  "arcs": [`,
    arcs.map((arc) => indent(JSON.stringify(arc), "    ")).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n");
}

/** Build `data/wards.topojson` from the cached ward features. Offline. */
export async function buildWards(): Promise<Cached> {
  const cache = await fetchWards(OFFLINE);
  const { meta } = cache;
  const features = await readWardFeatures(cache.path);
  const built = buildWardTopology(features);
  const islands = checkWardTopology(built, features.length);
  console.log(`wards: ${features.length}, with no neighbours: ${islands.join(", ") || "none"}`);

  const vintage = YearMonthCodec.encode(Temporal.PlainYearMonth.from({ year: meta.year, month: meta.month }));
  await mkdir(DATA_DIR, { recursive: true });
  const text = wardTopologyFile(built, {
    vintage,
    source: meta.service,
    attribution: boundaryAttribution(meta.year),
    params: PARAMS,
  });
  await writeFile(WARDS_TOPOJSON, text);
  return { path: WARDS_TOPOJSON, meta: { ...meta, bytes: Buffer.byteLength(text) }, fetched: true };
}
