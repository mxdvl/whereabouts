/** Small geometry and file helpers shared by the topology builds (administrative and postal). */
import type { Topology } from "topojson-specification";

/** Shoelace area of the rings of a polygon geometry (holes subtract), in m². */
export function area(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const ring = (r: readonly (readonly number[])[]) => Math.abs(r.slice(1).reduce((s, [x1, y1], i) => s + (r[i]![0]! * y1! - x1! * r[i]![1]!), 0)) / 2;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce((total, [outer, ...holes]) => total + ring(outer!) - holes.reduce((h, hole) => h + ring(hole), 0), 0);
}

/** One geometry per line and one arc per line, so a change is a small diff. */
export function outlineFile(built: Topology, header: Readonly<Record<string, unknown>>, level: string): string {
  const geometries = (built.objects[level] as unknown as { geometries: unknown[] }).geometries.map((g) => `      ${JSON.stringify(g)}`);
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

