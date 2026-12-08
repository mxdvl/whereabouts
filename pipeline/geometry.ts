/**
 * Small geometry and file helpers shared by the topology builds (administrative and postal), and the typed
 * wrappers of the topojson libraries: the library types are loose (`objects` are `GeometryObject`s, a property bag
 * is `any`), so every call that needs the shape of a result goes through one function here that parses it with the
 * schemas of `src/topology-schema.ts`, and the call sites carry no cast.
 */
import { feature, neighbors } from "topojson-client";
import { topology as buildTopology } from "topojson-server";
import type { Topology } from "topojson-specification";
import { z } from "zod";
import { type ArcGeometry, type areaGeometry, collection } from "../src/topology-schema.ts";
import type { Feature } from "./geo.ts";

/**
 * Wrapper of `topojson-server`: one object of area features into a shared-arc topology. The library's result is
 * not parsed here (8 million points before simplification); parse the final, simplified topology once.
 */
export function topologyOf(name: string, features: readonly Feature[]): Topology {
  const object: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [...features] };
  return buildTopology({ [name]: object });
}

/** The geometries of one object of a library topology, parsed with the schema of their `properties`. */
export function geometriesOf<P extends z.ZodType>(built: Topology, name: string, properties: P): z.infer<ReturnType<typeof areaGeometry<P>>>[] {
  const object = built.objects[name];
  if (object === undefined) throw new Error(`The topology has no object ${name}`);
  return collection(properties).parse(object).geometries;
}

/** `topojson-client` `neighbors`: for each geometry the indexes of those that share an arc with it. */
export const neighboursOf = (geometries: readonly ArcGeometry[]): number[][] => neighbors([...geometries]);

/** The GeoJSON of one geometry of a topology (a Polygon or MultiPolygon, tier tags kept as a third coordinate). */
export function shapeOf(built: Parameters<typeof feature>[0], geometry: ArcGeometry): GeoJSON.Polygon | GeoJSON.MultiPolygon {
  return geometry.type === "Polygon" ? feature(built, geometry).geometry : feature(built, geometry).geometry;
}

/** Shoelace area of the rings of a polygon geometry (holes subtract), in m². */
export function area(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const ring = (r: readonly (readonly number[])[]) => Math.abs(r.slice(1).reduce((s, [x1, y1], i) => s + (r[i]![0]! * y1! - x1! * r[i]![1]!), 0)) / 2;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce((total, [outer, ...holes]) => total + ring(outer!) - holes.reduce((h, hole) => h + ring(hole), 0), 0);
}

/** One geometry per line and one arc per line, so a change is a small diff. */
export function outlineFile(built: Topology, header: Readonly<Record<string, unknown>>, level: string): string {
  const geometries = geometriesOf(built, level, z.unknown()).map((g) => `      ${JSON.stringify(g)}`);
  const head = Object.entries(header).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`);
  return [
    "{",
    `  "type": "Topology",`,
    `${head.join(",\n")},`,
    `  "transform": ${JSON.stringify(built.transform)},`,
    `  "objects": {"${level}": {"type": "GeometryCollection", "geometries": [`,
    geometries.join(",\n"),
    "  ]}},",
    `  "arcs": [`,
    built.arcs.map((arc) => `    ${JSON.stringify(arc)}`).join(",\n"),
    "  ]",
    "}",
    "",
  ].join("\n");
}

