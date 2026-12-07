import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { z } from "zod";
import { WardCode } from "./codes.ts";
import { YearMonthCodec } from "./temporal.ts";
import { atTier } from "./tiers.ts";
import { Ward } from "./ward.ts";

const File = z.object({
  type: z.literal("Topology"),
  vintage: YearMonthCodec,
  source: z.string(),
  transform: z.object({ scale: z.tuple([z.number(), z.number()]), translate: z.tuple([z.number(), z.number()]) }),
  attribution: z.array(z.string()).readonly(),
  params: z.object({ tiers: z.array(z.number()) }).loose().optional(),
  objects: z.object({
    wards: z.object({
      type: z.literal("GeometryCollection"),
      geometries: z.array(z.object({ properties: Ward }).loose()).readonly(),
    }),
  }),
  // Arcs are ~900k points, built and checked by the pipeline; not re-validated here.
  arcs: z.array(z.unknown()),
});

export type WardIndex = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  wards: readonly Ward[];
  get: (code: WardCode) => Ward | undefined;
  /** The ward's outline as GeoJSON in BNG metres (EPSG:27700), with the points of map tier `tier` (default: all of them, the ward map's). */
  outline: (code: WardCode, tier?: number) => GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  search: (query: string, authority?: string) => readonly Ward[];
  /** Wards whose bounding box overlaps the rectangle (BNG metres), in file order. A superset of those that truly intersect it. */
  intersecting: (bounds: Bounds) => readonly Ward[];
}>;

/** A rectangle in BNG metres. */
export type Bounds = Readonly<{ minE: number; minN: number; maxE: number; maxN: number }>;

/** Lowercase, no accents or punctuation, `&` as `and`: "St. Mary's" ~ "st marys". */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Bounding boxes from the topology's arcs without decoding any geometry: one pass over the
 * delta-encoded arcs for each arc's box, then the union of the arcs each ward uses.
 */
function wardBoxes(
  arcs: readonly (readonly (readonly [number, number])[])[],
  transform: Readonly<{ scale: readonly [number, number]; translate: readonly [number, number] }>,
  wardArcs: readonly unknown[],
): Float64Array {
  const arcBoxes = new Float64Array(4 * arcs.length);
  arcs.forEach((arc, k) => {
    let qx = 0, qy = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [dx, dy] of arc) {
      qx += dx; qy += dy;
      minX = Math.min(minX, qx); maxX = Math.max(maxX, qx);
      minY = Math.min(minY, qy); maxY = Math.max(maxY, qy);
    }
    arcBoxes.set([
      minX * transform.scale[0] + transform.translate[0],
      minY * transform.scale[1] + transform.translate[1],
      maxX * transform.scale[0] + transform.translate[0],
      maxY * transform.scale[1] + transform.translate[1],
    ], 4 * k);
  });
  const boxes = new Float64Array(4 * wardArcs.length);
  wardArcs.forEach((nested, i) => {
    let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
    function visit(value: unknown): void {
      if (Array.isArray(value)) return value.forEach(visit);
      const k = (value as number) < 0 ? ~(value as number) : (value as number); // a negative index is the arc reversed
      minE = Math.min(minE, arcBoxes[4 * k]!); minN = Math.min(minN, arcBoxes[4 * k + 1]!);
      maxE = Math.max(maxE, arcBoxes[4 * k + 2]!); maxN = Math.max(maxN, arcBoxes[4 * k + 3]!);
    }
    visit(nested);
    boxes.set([minE, minN, maxE, maxN], 4 * i);
  });
  return boxes;
}

export function parseWards(json: unknown): WardIndex {
  const file = File.parse(json);
  const geometries = file.objects.wards.geometries;
  const wards = geometries.map((g) => g.properties);
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  const keys = wards.map((ward) => ({
    names: [ward.name, ward.nameCy].filter((n) => n !== undefined).map(normalise),
    authority: normalise(ward.ladName),
  }));
  const topology = file as unknown as Topology;
  const coarser = new Map<number, Topology>();
  let boxes: Float64Array | undefined; // minE, minN, maxE, maxN for each ward, built on first use

  return {
    vintage: file.vintage,
    attribution: file.attribution,
    wards,
    get: (code) => wards[byCode.get(code) ?? -1],
    outline: (code, tier) => {
      const i = byCode.get(code);
      if (i === undefined) throw new Error(`Unknown ward ${code}`);
      const finest = (file.params?.tiers.length ?? 1) - 1;
      const at = tier === undefined || tier >= finest ? topology : (coarser.get(tier) ?? coarser.set(tier, atTier(topology, tier, finest)).get(tier)!);
      return feature(at, (at === topology ? geometries[i] : (at.objects["wards"] as unknown as { geometries: unknown[] }).geometries[i]) as never) as never;
    },
    intersecting: (bounds) => {
      boxes ??= wardBoxes(file.arcs as readonly (readonly (readonly [number, number])[])[], file.transform, geometries.map((g) => (g as { arcs?: unknown }).arcs));
      const b = boxes;
      return wards.filter((_, i) => b[4 * i]! <= bounds.maxE && b[4 * i + 2]! >= bounds.minE && b[4 * i + 1]! <= bounds.maxN && b[4 * i + 3]! >= bounds.minN);
    },
    search: (query, authority) => {
      const q = normalise(query);
      if (q === "") return [];
      const a = authority === undefined ? undefined : normalise(authority);
      const inAuthority = (i: number) => a === undefined || keys[i]!.authority.includes(a);
      const hits = (matches: (name: string) => boolean) =>
        wards.filter((_, i) => inAuthority(i) && keys[i]!.names.some(matches));
      const exact = hits((name) => name === q);
      return exact.length > 0 ? exact : hits((name) => name.includes(q));
    },
  };
}
