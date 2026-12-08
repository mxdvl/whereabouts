/**
 * Outlines of authorities, regions and nations as GeoJSON in BNG metres, decoded from the one
 * shared-arc topology (`data/england-wales.topo.json`) that also holds the wards. Each level
 * keeps only the points its map scale needs (`atTier`). No I/O and no `node:*`.
 */
import { decodeGeometry, geometryBounds, slim, type Packed } from "./arcs.ts";
import { z } from "zod";
import { AreaProperties } from "./topology-schema.ts";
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
  all: (level: OutlineLevel, tier?: number) => readonly Shape[];
  get: (level: OutlineLevel, code: string, tier?: number) => Shape | undefined;
  /** Shapes of a level whose bounding box overlaps the rectangle. */
  intersecting: (level: OutlineLevel, bounds: Bounds, tier?: number) => readonly Shape[];
  /** The vintage of the ward boundaries they were dissolved from. */
  vintage: string;
}>;

const File = z.object({ vintage: z.string() }).loose();

const OBJECT_OF = { nation: "nations", region: "regions", authority: "authorities" } as const;
/** The detail tier of the map whose places are of this level (see `tiers` in pipeline/topology.ts): a map draws everything at the tier of its children. */
export const TIER_OF = { nation: 0, region: 1, authority: 2, ward: 3 } as const;

/** Index the shared packed topology (`src/arcs.ts`), decoding each level on first use. */
export function parseOutlines(source: Packed): Outlines {
  const file = File.parse(source.head);
  const properties = Object.fromEntries(Object.values(OBJECT_OF).map((name) => [name, source.head.objects[name]!.geometries.map((g) => AreaProperties.parse(g.properties))]));
  const packed = slim(source, Object.values(OBJECT_OF)); // without the wards' properties: this holds no more than it needs
  const decoded = new Map<string, readonly Shape[]>();
  const byCode = new Map<string, ReadonlyMap<string, Shape>>();
  const all = (level: OutlineLevel, tier: number = TIER_OF[level]): readonly Shape[] => {
    const key = `${level}:${tier}`;
    const known = decoded.get(key);
    if (known !== undefined) return known;
    const name = OBJECT_OF[level];
    // The outline is decoded each time it is read, from the packed arcs: only codes and bounds are held.
    const shapes = packed.head.objects[name]!.geometries.map((g, i): Shape => {
      const { code, parent } = properties[name]![i]!;
      return {
        code,
        parent,
        get outline() {
          return decodeGeometry(packed, g, tier);
        },
        bounds: geometryBounds(packed, g),
      };
    });
    decoded.set(key, shapes);
    byCode.set(key, new Map(shapes.map((s) => [s.code, s])));
    return shapes;
  };
  return {
    all,
    get: (level, code, tier = TIER_OF[level]) => (all(level, tier), byCode.get(`${level}:${tier}`)!.get(code)),
    intersecting: (level, b, tier) => all(level, tier).filter((s) => s.bounds.minE <= b.maxE && s.bounds.maxE >= b.minE && s.bounds.minN <= b.maxN && s.bounds.maxN >= b.minN),
    vintage: file.vintage,
  };
}
