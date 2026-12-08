/** Small geometry and file helpers shared by the topology builds (administrative and postal). */

/** Shoelace area of the rings of a polygon geometry (holes subtract), in m². */
export function area(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const ring = (r: readonly (readonly number[])[]) => Math.abs(r.slice(1).reduce((s, [x1, y1], i) => s + (r[i]![0]! * y1! - x1! * r[i]![1]!), 0)) / 2;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce((total, [outer, ...holes]) => total + ring(outer!) - holes.reduce((h, hole) => h + ring(hole), 0), 0);
}
