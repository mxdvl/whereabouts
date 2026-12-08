/**
 * The shapes of a TopoJSON file as zod schemas: parse where data enters the program, then use the inferred types
 * everywhere instead of casting what the topojson libraries return. No `node:*` imports, so the Worker may import it.
 *
 * Cost rules. A schema here describes the whole file, but a parse is only cheap for the head:
 * - `Head` and the objects: a few thousand geometries; fine at runtime (the packed head, `src/arcs.ts`).
 * - `Arcs` (880,000 points in the administrative topology): parse at build time in the pipeline, or in a test.
 *   Never in the Worker or a site worker; there the packed typed-array decoder (`openArcs`) is the boundary for arcs.
 *
 * The inferred types are deliberately mutable (no `.readonly()`): they are passed to `topojson-client` and
 * `topojson-simplify`, whose types are mutable, so that no cast sits in between.
 */
import { z } from "zod";
import { Ward } from "./ward.ts";

const Pair = z.tuple([z.number(), z.number()]);

/** An arc point: `[x, y]`, or `[x, y, tier]` when tagged with the coarsest map tier that needs it (`src/tiers.ts`). Deltas once quantised. */
export const Point = z.union([Pair, z.tuple([z.number(), z.number(), z.number()])]);
export type Point = z.infer<typeof Point>;

export const Arc = z.array(Point);
export type Arc = z.infer<typeof Arc>;

/** The arcs of a topology. Large: see the cost rules above. */
export const Arcs = z.array(Arc);
export type Arcs = z.infer<typeof Arcs>;

export const Transform = z.object({ scale: Pair, translate: Pair });
export type Transform = z.infer<typeof Transform>;

/** Arc indexes, negative (`~i`) for an arc walked backwards. */
const Index = z.number().int();

/** `params` of a tiered topology (`pipeline/tiered-topology.ts`): `tiers` are triangle areas in m², widest map first. */
export const Params = z.object({ tiers: z.array(z.number()).optional(), quantization: z.number().optional() }).loose();
export type Params = z.infer<typeof Params>;

/** A Polygon or MultiPolygon of arc indexes, with its `properties` parsed by `properties`. The only geometries we build. */
export function areaGeometry<P extends z.ZodType>(properties: P) {
  return z.discriminatedUnion("type", [
    z.object({ type: z.literal("Polygon"), arcs: z.array(z.array(Index)), properties }),
    z.object({ type: z.literal("MultiPolygon"), arcs: z.array(z.array(z.array(Index))), properties }),
  ]);
}

/** A geometry of arc indexes whose properties are not looked at: what decoding arcs needs. */
/** Properties we do not look at: any object, or none. */
const Anything = z.record(z.string(), z.unknown()).optional();
export type ArcGeometry = z.infer<ReturnType<typeof areaGeometry<typeof Anything>>>;

/** One named object: a collection of area geometries. */
export function collection<P extends z.ZodType>(properties: P) {
  return z.object({ type: z.literal("GeometryCollection"), geometries: z.array(areaGeometry(properties)) });
}

/** The properties of a dissolved level (an authority, region or nation, a postal sector, district or area): its code and its parent's. */
export const AreaProperties = z.object({ code: z.string(), parent: z.string().optional() });
export type AreaProperties = z.infer<typeof AreaProperties>;

/** The objects of a topology, whatever their properties: only the structure we need to decode arcs. */
export const AnyObjects = z.record(z.string(), z.object({ type: z.literal("GeometryCollection"), geometries: z.array(areaGeometry(Anything)) }));

/** A topology without its arcs (the packed head): the transform, the objects and any foreign members (vintage, attribution, params). */
export const Head = z.object({ transform: Transform, params: Params.optional(), objects: AnyObjects }).loose();
export type Head = z.infer<typeof Head>;

/** A whole topology as the pipeline reads and builds it, arcs included. Parse only at build time. */
export const Topology = Head.extend({ type: z.literal("Topology"), arcs: Arcs });
export type Topology = z.infer<typeof Topology>;

/** The administrative topology's objects: wards, authorities, regions and nations over the same arcs. */
export const AdministrativeObjects = z.object({
  wards: collection(Ward),
  // Optional only because a build without levels (a test) has none: `checkLevels` insists on all three for the real one.
  authorities: collection(AreaProperties).optional(),
  regions: collection(AreaProperties).optional(),
  nations: collection(AreaProperties).optional(),
});
export type AdministrativeObjects = z.infer<typeof AdministrativeObjects>;

/** `data/england-wales.topo.json` as the pipeline builds and reads it. Parse only at build time. */
export const AdministrativeTopology = Topology.extend({ objects: AdministrativeObjects });
export type AdministrativeTopology = z.infer<typeof AdministrativeTopology>;
