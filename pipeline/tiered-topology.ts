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

type Collection = { geometries: { arcs?: unknown }[] };

/**
 * The topology without the arcs no geometry uses (the edges inside a dissolved shape), renumbered in
 * the same order. Arc indexes in a geometry are `i` forward or `~i` reversed, and keep their direction.
 */
export function pruneArcs(topology: Topology): Topology {
  const used = new Set<number>();
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(visit);
    else used.add((value as number) < 0 ? ~(value as number) : (value as number));
  };
  const collections = Object.values(topology.objects) as unknown as Collection[];
  for (const { geometries } of collections) for (const { arcs } of geometries) visit(arcs);
  const renumber = new Map<number, number>();
  const arcs = (topology.arcs as unknown as number[][][]).filter((_, i) => used.has(i) && renumber.set(i, renumber.size) !== undefined);
  const remap = (value: unknown): unknown => (Array.isArray(value) ? value.map(remap) : (value as number) < 0 ? ~renumber.get(~(value as number))! : renumber.get(value as number)!);
  const objects = Object.fromEntries(Object.entries(topology.objects).map(([name, object]) => [name, { ...object, geometries: (object as unknown as Collection).geometries.map((g) => ({ ...g, arcs: remap(g.arcs) })) }]));
  return { ...topology, objects, arcs } as unknown as Topology;
}

/** Replace every ring (an array of arc indexes) in a geometry's nested `arcs` with `change(ring)`. */
const mapRings = (arcs: unknown, change: (ring: number[]) => number[]): unknown =>
  (arcs as unknown[]).length > 0 && typeof (arcs as unknown[])[0] === "number" ? change(arcs as number[]) : (arcs as unknown[]).map((inner) => mapRings(inner, change));
const eachRing = (arcs: unknown, visit: (ring: number[]) => void): void => void mapRings(arcs, (ring) => (visit(ring), ring));

/**
 * Join arcs end to end wherever the point between them is no junction: where every ring that runs an
 * arc goes on to the same next one. Pruning leaves the arcs cut at the junctions of the Output Areas
 * that were dissolved; an edge between two sectors then has a point at every one of them, which no
 * coarse map should keep. Every ring is renumbered and keeps its shape; arcs keep their points.
 */
export function joinArcs(topology: Topology): Topology {
  const arcs = topology.arcs as unknown as number[][][];
  const collections = Object.values(topology.objects) as unknown as Collection[];
  const rings: number[][] = [];
  for (const { geometries } of collections) for (const { arcs: nested } of geometries) eachRing(nested, (ring) => rings.push(ring));
  // For each signed arc, what follows it and what precedes it in any ring (a ring is a cycle), and the same read backwards.
  const next = new Map<number, Set<number>>();
  const previous = new Map<number, Set<number>>();
  const add = (map: Map<number, Set<number>>, key: number, value: number) => (map.get(key) ?? map.set(key, new Set()).get(key)!).add(value);
  for (const ring of rings) {
    ring.forEach((arc, i) => {
      const following = ring[(i + 1) % ring.length]!;
      add(next, arc, following);
      add(previous, following, arc);
      add(next, ~following, ~arc);
      add(previous, ~arc, ~following);
    });
  }
  const norm = (arc: number) => (arc < 0 ? ~arc : arc);
  const link = (arc: number): number | undefined => {
    const [only, ...rest] = next.get(arc) ?? [];
    if (only === undefined || rest.length > 0 || norm(only) === norm(arc)) return undefined;
    const before = previous.get(only)!;
    return before.size === 1 && before.has(arc) ? only : undefined;
  };
  const back = (arc: number): number | undefined => {
    const [only, ...rest] = previous.get(arc) ?? [];
    return only === undefined || rest.length > 0 || link(only) !== arc ? undefined : only;
  };
  const joined: number[][][] = [];
  const to = new Map<number, number>(); // signed old arc -> new arc, forward (`~n` reversed)
  for (let k = 0; k < arcs.length; k++) {
    if (to.has(k)) continue;
    // Walk back to the head of the chain this arc is in (a closed chain has no head: start at the arc itself).
    let head = k;
    for (let at = back(head); at !== undefined && at !== k; at = back(head)) head = at;
    const chain = [head];
    for (let at = link(head); at !== undefined && at !== head && !chain.some((c) => norm(c) === norm(at!)); at = link(at)) chain.push(at);
    const points: number[][] = [];
    for (const arc of chain) {
      const part = arc < 0 ? arcs[~arc]!.toReversed() : arcs[arc]!;
      points.push(...(points.length === 0 ? part : part.slice(1)));
    }
    for (const arc of chain) {
      to.set(arc, joined.length);
      to.set(~arc, ~joined.length);
    }
    joined.push(points);
  }
  // A run of arcs that became one is written once, also where it wraps round the start of the ring.
  const renumber = (ring: number[]) => {
    const mapped = ring.map((arc) => to.get(arc)!).filter((arc, i, all) => arc !== all[i - 1]);
    while (mapped.length > 1 && mapped.at(-1) === mapped[0]) mapped.pop();
    return mapped;
  };
  const objects = Object.fromEntries(Object.entries(topology.objects).map(([name, object]) => [name, { ...object, geometries: (object as unknown as Collection).geometries.map((g) => ({ ...g, arcs: mapRings(g.arcs, renumber) })) }]));
  return { ...topology, objects, arcs: joined } as unknown as Topology;
}

/**
 * Add `levels` to a full-detail topology (unsimplified, unquantised, with the finest geometries
 * in `finest`), then simplify, quantise and tag every point once. Deterministic.
 *
 * With `keepFinest: false` the finest geometries are left out of the result, and so are the arcs
 * only they use (the edges between two members of the same shape): the levels are all that is kept,
 * and arcs are joined where no ring branches (`joinArcs`).
 *
 * With `keepBends: true` every arc keeps its most significant point at every tier (two for an arc
 * that closes on itself), so a small shape never collapses to a line or a point on a coarse map.
 * Left off for the administrative topology, whose shapes are all large.
 */
export function tieredTopology(full: Topology, finest: string, levels: readonly Level[], params: TierParams, { keepFinest = true, keepBends = false }: Readonly<{ keepFinest?: boolean; keepBends?: boolean }> = {}): Topology {
  const geometries = (full.objects[finest] as unknown as { geometries: Stored[] }).geometries;
  const objects: Topology["objects"] = keepFinest ? { [finest]: full.objects[finest]! } : {};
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
  const shared = { ...full, objects } as Topology;
  const weighted = presimplify((keepFinest ? shared : joinArcs(pruneArcs(shared))) as never, planarTriangleArea) as unknown as Topology;
  if (keepBends) {
    for (const arc of weighted.arcs as unknown as number[][][]) {
      if (arc.length < 3) continue;
      const closed = arc[0]![0] === arc.at(-1)![0] && arc[0]![1] === arc.at(-1)![1];
      const interior = Array.from({ length: arc.length - 2 }, (_, i) => i + 1).toSorted((a, b) => arc[b]![2]! - arc[a]![2]!);
      for (const i of interior.slice(0, closed ? 2 : 1)) arc[i]![2] = Infinity;
    }
  }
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
