/**
 * Outlines of authorities, regions and nations as GeoJSON in BNG metres, from the files
 * `pipeline/outlines.ts` dissolves out of the ward boundaries. No I/O and no `node:*`.
 */
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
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

export type OutlineTexts = Readonly<Record<"nations" | "regions" | "authorities", unknown>>;

const File = z.object({ type: z.literal("Topology"), vintage: z.string() }).loose();

const FILE_OF = { nation: "nations", region: "regions", authority: "authorities" } as const;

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

/** Parse the three outline files (as parsed JSON), decoding each level on first use. */
export function parseOutlines(files: OutlineTexts): Outlines {
  const decoded = new Map<OutlineLevel, readonly Shape[]>();
  const byCode = new Map<OutlineLevel, ReadonlyMap<string, Shape>>();
  const all = (level: OutlineLevel): readonly Shape[] => {
    const known = decoded.get(level);
    if (known !== undefined) return known;
    const name = FILE_OF[level];
    const topology = files[name] as Topology;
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
    vintage: File.parse(files.nations).vintage,
  };
}
