/**
 * Generic: one TopoJSON for a hierarchy of areas (wards, authorities, regions, nations; later
 * Output Areas, sectors, districts, areas) over the same arcs, so a parent's edge is exactly its
 * children's edges and every level has the same precision.
 *
 * Each point is tagged with the coarsest map scale ("tier") at which it is still worth drawing, as
 * a third coordinate, left off the finest tier: tier 0 is the widest map. A map at tier `t` keeps the points tagged `<= t`
 * (`atTier`, in src/tiers.ts), so a nation map decodes a few thousand points, not the million.
 */
import { feature, mergeArcs, quantize } from "topojson-client";
import { planarTriangleArea, presimplify } from "topojson-simplify";
import type { Topology } from "topojson-specification";

export type Stored = { type: string; arcs: unknown; properties: Record<string, unknown> };

export type Level = Readonly<{
  /** Name of the object in the output. */
  name: string;
  /** The code of the area a finest geometry belongs to at this level; undefined to leave it out. */
  groupOf: (finest: Readonly<Record<string, unknown>>) => string | undefined;
  /** The code of the level's parent area (recorded as `parent`), if it has one. */
  parentOf?: (code: string) => string | undefined;
}>;

export type TierParams = Readonly<{
  /** Triangle areas in m², widest map first; points under the last one are dropped. */
  tiers: readonly number[];
  /** Grid cells along the longer side of the whole topology. */
  quantization: number;
}>;

/** Signed shoelace area of a ring of coordinates. */
const signedArea = (ring: readonly (readonly number[])[]): number =>
  ring.slice(1).reduce((sum, [x1, y1], i) => sum + (ring[i]![0]! * y1! - x1! * ring[i]![1]!), 0) / 2;

function inside(point: readonly number[], ring: readonly (readonly number[])[]): boolean {
  let result = false;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = ring[i - 1]!;
    const [bx, by] = ring[i]!;
    if (ay! > point[1]! !== by! > point[1]! && point[0]! < ((bx! - ax!) * (point[1]! - ay!)) / (by! - ay!) + ax!) result = !result;
  }
  return result;
}

/**
 * The geometry without its zero-area polygons (slivers and lines in the source). They hide no
 * ground, and a ring of no area confuses the dissolving.
 */
export function solid(full: Topology, geometry: Stored): Stored {
  const polygons = geometry.type === "Polygon" ? [geometry.arcs] : (geometry.arcs as unknown[]);
  const kept = polygons.filter((arcs) => {
    const { geometry: g } = feature(full, { type: "Polygon", arcs } as never) as unknown as { geometry: GeoJSON.Polygon };
    return signedArea(g.coordinates[0]!) !== 0;
  });
  return { ...geometry, type: "MultiPolygon", arcs: kept };
}

/**
 * `mergeArcs` returns a group pinched at a point (the South East) as pieces of one ring, each open: it
 * ends where the next piece starts. Open pieces are chained end to start until they close, so no ring
 * is ever drawn with a straight line from its end back to its start.
 */
export function closeRings(rings: readonly number[][], coordinatesOf: (rings: number[][]) => readonly (readonly number[])[]): number[][] {
  /** Metres between two points. Pieces of a pinched ring meet within a few metres, not exactly. */
  const gap = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
  const ends = (arcs: number[]) => {
    const points = coordinatesOf([arcs]);
    return { first: points[0]!, last: points.at(-1)! };
  };
  const pending = rings.map((arcs) => arcs.slice());
  const done: number[][] = [];
  while (pending.length > 0) {
    let chain: number[] = pending.shift()!;
    for (;;) {
      const { first, last } = ends(chain);
      if (gap(first, last) < 1) break;
      const near = pending.map((other, i) => ({ i, d: gap(ends(other).first, last) })).filter(({ d }) => d < 25).toSorted((a, b) => a.d - b.d)[0];
      if (near === undefined) break;
      const next = near.i;
      chain = [...chain, ...pending.splice(next, 1)[0]!];
    }
    done.push(chain);
  }
  return done;
}

/**
 * Dissolve `members` along their shared arcs into a MultiPolygon. `mergeArcs` returns one polygon
 * per connected group, with the largest ring as exterior and every other ring as a hole; but a
 * group pinched at a point has several exteriors (the South East does). So rings are classified
 * here by winding, as the source wound its outer rings, and each hole goes to the smallest exterior around it.
 */
export function dissolve(full: Topology, members: readonly Stored[]): { type: "MultiPolygon"; arcs: number[][][][] } {
  const coordinatesOf = (arcs: number[][]) => (feature(full, { type: "Polygon", arcs } as never) as unknown as { geometry: GeoJSON.Polygon }).geometry.coordinates[0]!;
  const rings = closeRings((mergeArcs(full, members as never).arcs as unknown as number[][][][]).flat() as unknown as number[][], coordinatesOf).map((arcs) => {
    const coordinates = coordinatesOf([arcs]);
    return { arcs, coordinates, area: signedArea(coordinates) };
  }).filter((ring) => ring.area !== 0);
  // Outer rings of the source are all wound one way; the biggest ring tells which.
  const exteriorSign = Math.sign(rings.toSorted((a, b) => Math.abs(b.area) - Math.abs(a.area))[0]?.area ?? 0);
  const polygons = rings.filter((r) => Math.sign(r.area) === exteriorSign).map((outer) => ({ outer, holes: [] as typeof rings }));
  for (const hole of rings.filter((r) => Math.sign(r.area) !== exteriorSign)) {
    // Most of a hole's vertices lie inside its exterior (a few may touch the edge); no ring is ever dropped.
    const score = (p: (typeof polygons)[number]) => hole.coordinates.filter((point) => inside(point, p.outer.coordinates)).length;
    const best = polygons.toSorted((a, b) => score(b) - score(a) || Math.abs(a.outer.area) - Math.abs(b.outer.area))[0];
    best?.holes.push(hole);
  }
  return { type: "MultiPolygon", arcs: polygons.map(({ outer, holes }) => [outer.arcs, ...holes.map((h) => h.arcs)]) as unknown as number[][][][] };
}

/**
 * Add `levels` to a full-detail topology (unsimplified, unquantised, with the finest geometries
 * in `finest`), then simplify, quantise and tag every point once. Deterministic.
 */
export function tieredTopology(full: Topology, finest: string, levels: readonly Level[], params: TierParams): Topology {
  const geometries = (full.objects[finest] as unknown as { geometries: Stored[] }).geometries;
  const objects: Topology["objects"] = { [finest]: full.objects[finest]! };
  const solids = geometries.map((geometry) => solid(full, geometry));
  for (const level of levels) {
    const groups = new Map<string, Stored[]>();
    for (const geometry of solids) {
      const code = level.groupOf(geometry.properties);
      if (code !== undefined) (groups.get(code) ?? groups.set(code, []).get(code)!).push(geometry);
    }
    const shapes = [...groups].toSorted(([a], [b]) => a.localeCompare(b, "en")).map(([code, members]) => {
      const parent = level.parentOf?.(code);
      // Dissolving reuses the arc indexes of the finest level, so edges cannot drift apart.
      return { ...dissolve(full, members), properties: { code, ...(parent === undefined ? {} : { parent }) } };
    });
    objects[level.name] = { type: "GeometryCollection", geometries: shapes } as never;
  }
  const weighted = presimplify({ ...full, objects } as never, planarTriangleArea) as unknown as Topology;
  const floor = params.tiers.at(-1)!;
  const kept = { ...weighted, arcs: (weighted.arcs as unknown as number[][][]).map((arc) => arc.filter((p) => (p[2] ?? Infinity) >= floor)) };
  const built = quantize(kept as never, params.quantization) as unknown as Topology;
  for (const arc of built.arcs as unknown as number[][][]) {
    for (const point of arc) {
      const tier = params.tiers.findIndex((threshold) => (point[2] ?? Infinity) >= threshold);
      // The finest tier is the common case and the tag is left off: it costs 2 bytes a point.
      if (tier >= 0 && tier < params.tiers.length - 1) point[2] = tier;
      else point.length = 2;
    }
  }
  return built;
}
