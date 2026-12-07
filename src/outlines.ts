/**
 * Outlines of authorities, regions and nations as GeoJSON in BNG metres, decoded from the one
 * shared-arc topology (`data/england-wales.topo.json`) that also holds the wards. Each level
 * keeps only the points its map scale needs (`atTier`). No I/O and no `node:*`.
 */
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { atTier } from "./tiers.ts";
import { z } from "zod";
import type { Bounds } from "./wards.ts";

export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;
export type OutlineLevel = "nation" | "region" | "authority";

export type Shape = Readonly<{
  code: string;
  /** The region of an authority (its nation in Wales), the nation of a region. */
  parent: string | undefined;
  outline: Outline;
  bounds: Bounds;
}>;

export type Outlines = Readonly<{
  /** Every shape of a level, in file order. */
  all: (level: OutlineLevel) => readonly Shape[];
  get: (level: OutlineLevel, code: string) => Shape | undefined;
  /** Shapes of a level whose bounding box overlaps the rectangle. */
  intersecting: (level: OutlineLevel, bounds: Bounds) => readonly Shape[];
  /** The vintage of the ward boundaries they were dissolved from. */
  vintage: string;
}>;

const File = z.object({ type: z.literal("Topology"), vintage: z.string(), params: z.object({ tiers: z.array(z.number()) }) }).loose();

const OBJECT_OF = { nation: "nations", region: "regions", authority: "authorities" } as const;
/** The detail tier of each level's map (see `tiers` in pipeline/topology.ts). */
const TIER_OF = { nation: 0, region: 1, authority: 2 } as const;

function boundsOf(outline: Outline): Bounds {
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
  for (const polygon of outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates) {
    for (const [e, n] of polygon[0]!) {
      minE = Math.min(minE, e!); maxE = Math.max(maxE, e!);
      minN = Math.min(minN, n!); maxN = Math.max(maxN, n!);
    }
  }
  return { minE, minN, maxE, maxN };
}

/** Parse the shared topology (as parsed JSON), decoding each level on first use. */
export function parseOutlines(json: unknown): Outlines {
  const file = File.parse(json);
  const source = json as Topology;
  const decoded = new Map<OutlineLevel, readonly Shape[]>();
  const byCode = new Map<OutlineLevel, ReadonlyMap<string, Shape>>();
  const all = (level: OutlineLevel): readonly Shape[] => {
    const known = decoded.get(level);
    if (known !== undefined) return known;
    const name = OBJECT_OF[level];
    const topology = atTier(source, TIER_OF[level], file.params.tiers.length - 1);
    const collection = feature(topology, topology.objects[name] as never) as unknown as GeoJSON.FeatureCollection<Outline, { code: string; parent?: string }>;
    const shapes = collection.features.map((f) => ({ code: f.properties.code, parent: f.properties.parent, outline: f.geometry, bounds: boundsOf(f.geometry) }));
    decoded.set(level, shapes);
    byCode.set(level, new Map(shapes.map((s) => [s.code, s])));
    return shapes;
  };
  return {
    all,
    get: (level, code) => (all(level), byCode.get(level)!.get(code)),
    intersecting: (level, b) => all(level).filter((s) => s.bounds.minE <= b.maxE && s.bounds.maxE >= b.minE && s.bounds.minN <= b.maxN && s.bounds.maxN >= b.minN),
    vintage: file.vintage,
  };
}
