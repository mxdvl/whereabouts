import { deepEqual, equal, match, ok, throws } from "node:assert/strict";

const close = (actual: number, expected: number) => ok(Math.abs(actual - expected) < 1e-3 * expected, `${actual} is not ${expected}`);
import { test } from "node:test";
import type { Feature } from "./geo.ts";
import { readFileSync } from "node:fs";
import type { Topology } from "topojson-specification";
import { decodeGeometry, packedFromJson } from "../src/arcs.ts";
import { areaOf, buildPostalTopology, checkPostal, majoritySectors, sharedEdgeProblems } from "./postal.ts";
import { area } from "./geometry.ts";

/** A 10 m square Output Area at column `x`, row `y` of a grid. */
const oa = (code: string, x: number, y: number): Feature => ({
  type: "Feature",
  properties: { code },
  geometry: { type: "Polygon", coordinates: [[[x * 10, y * 10], [x * 10, y * 10 + 10], [x * 10 + 10, y * 10 + 10], [x * 10 + 10, y * 10], [x * 10, y * 10]]] },
});
// Two postcode areas: AB (districts AB1, AB2) and C (district C1).
const oas = [oa("E00000001", 0, 0), oa("E00000002", 1, 0), oa("E00000003", 2, 0), oa("E00000004", 3, 0), oa("E00000005", 0, 5)];
const rows = [
  // OA 1 and 2 are in AB1 1; OA 2 straddles with one postcode in AB1 2 but the majority is AB1 1.
  { postcode: "AB1 1AA", oa: "E00000001" }, { postcode: "AB1 1AB", oa: "E00000001" },
  { postcode: "AB1 1AC", oa: "E00000002" }, { postcode: "AB1 1AD", oa: "E00000002" }, { postcode: "AB1 2AA", oa: "E00000002" },
  { postcode: "AB1 2AB", oa: "E00000003" },
  { postcode: "AB2 1AA", oa: "E00000004" },
  { postcode: "C1 1AA", oa: "E00000005" },
];

test("an Output Area goes to the sector with most of its postcodes; ties to the alphabetically first", () => {
  const assigned = majoritySectors(rows);
  equal(assigned.get("E00000002"), "AB1 1");
  equal(assigned.get("E00000003"), "AB1 2");
  const tie = majoritySectors([{ postcode: "AB1 2AA", oa: "E00000009" }, { postcode: "AB1 1AA", oa: "E00000009" }]);
  equal(tie.get("E00000009"), "AB1 1");
});

test("a postcode with no Output Area is an error", () => {
  throws(() => majoritySectors([{ postcode: "AB1 1AA", oa: "" }]), /no Output Area/);
});

/** Every point of these 10 m squares is worth keeping at every tier: their areas can be compared exactly. */
const FINE = { tiers: [10, 5, 1], quantization: 1e5 } as const;

/** The decoded geometry of one shape of the built topology at a tier. */
const shapeAt = (built: Topology, name: string, code: string, tier: number) => {
  const geometries = (built.objects[name] as unknown as { geometries: { type: string; arcs: unknown; properties: { code: string } }[] }).geometries;
  return decodeGeometry(packedFromJson(built), geometries.find((g) => g.properties.code === code)!, tier);
};
const codesOf = (built: Topology, name: string) => (built.objects[name] as unknown as { geometries: { properties: { code: string; parent?: string } }[] }).geometries.map((g) => g.properties);

test("OAs dissolve into sectors, districts, areas and the land that each cover the same ground", () => {
  const assigned = majoritySectors(rows);
  const built = buildPostalTopology(oas, assigned, FINE);
  checkPostal(oas, assigned, built);
  deepEqual(codesOf(built, "sectors"), [{ code: "AB1 1", parent: "AB1" }, { code: "AB1 2", parent: "AB1" }, { code: "AB2 1", parent: "AB2" }, { code: "C1 1", parent: "C1" }]);
  deepEqual(codesOf(built, "districts").map((p) => p.code), ["AB1", "AB2", "C1"]);
  deepEqual(codesOf(built, "areas").map((p) => p.code), ["AB", "C"]);
  deepEqual(codesOf(built, "land"), [{ code: "land" }]);
  equal(Object.keys(built.objects).includes("oas"), false, "the Output Areas themselves are not kept");
  for (const tier of [0, 1, 2]) {
    close(area(shapeAt(built, "sectors", "AB1 1", tier)), 200);
    close(area(shapeAt(built, "districts", "AB1", tier)), 300);
    close(area(shapeAt(built, "areas", "AB", tier)), 400);
    close(area(shapeAt(built, "land", "land", tier)), 500);
  }
  // Adjacent OAs dissolve into one ring: no sliver, no internal boundary.
  const geometry = shapeAt(built, "areas", "AB", 2);
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  equal(polygons.length, 1);
  equal(polygons[0]!.length, 1);
  equal(areaOf("EC1A"), "EC");
});

test("a lone small shape keeps an area at the coarsest tier: every arc keeps its most significant bend", () => {
  const lone = [oa("E00000001", 0, 0)];
  const built = buildPostalTopology(lone, majoritySectors([{ postcode: "AB1 1AA", oa: "E00000001" }]));
  for (const tier of [0, 1, 2]) ok(area(shapeAt(built, "sectors", "AB1 1", tier)) > 0, `tier ${tier}`);
});

test("the checks catch an assigned OA with no boundary", () => {
  const assigned = majoritySectors([...rows, { postcode: "AB3 1AA", oa: "E00000099" }]);
  throws(() => checkPostal(oas, assigned, buildPostalTopology(oas, assigned, FINE)), /no boundary/);
});

test("the checks catch a level that does not cover the land", () => {
  const assigned = majoritySectors(rows);
  const built = buildPostalTopology(oas, assigned, FINE);
  const broken = { ...built, objects: { ...built.objects, districts: { type: "GeometryCollection", geometries: (built.objects["districts"] as unknown as { geometries: unknown[] }).geometries.slice(1) } } } as unknown as Topology;
  throws(() => checkPostal(oas, assigned, broken), /districts cover/);
});

/** A grid of 4 x 4 cells, 1 km each, whose every side has a kink: shared sides carry the same kink so cells still meet exactly. */
function jagged(): Readonly<{ oas: readonly Feature[]; assignment: ReadonlyMap<string, string> }> {
  type Point = readonly [number, number];
  /** The two kinks of the side between two corners, a third and two thirds along: the same whichever way round it is walked. */
  const kinks = (a: Point, b: Point): Point[] => {
    const forward = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    const [p, q] = forward ? [a, b] : [b, a];
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const length = Math.hypot(dx, dy);
    const at = (along: number, salt: number): Point => {
      const h = (Math.imul(p[0] * 7 + p[1] * 13 + q[0] * 31 + q[1] * 57 + salt * 101, 2654435761) >>> 0) % 1000;
      const push = ((h % 140) + 6) * (h % 2 === 0 ? 1 : -1);
      return [p[0] + dx * along + (-dy / length) * push, p[1] + dy * along + (dx / length) * push];
    };
    const list = [at(1 / 3, 1), at(2 / 3, 2)];
    return forward ? list : list.toReversed();
  };
  const features: Feature[] = [];
  const assignment = new Map<string, string>();
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const corners: Point[] = [[x, y], [x, y + 1], [x + 1, y + 1], [x + 1, y]].map(([cx, cy]) => [cx! * 1000, cy! * 1000] as const);
    const ring = [...corners.flatMap((c, i) => [c, ...kinks(c, corners[(i + 1) % 4]!)]), corners[0]!];
    const code = `E0000${String(y * 4 + x).padStart(4, "0")}`;
    features.push({ type: "Feature", properties: { code }, geometry: { type: "Polygon", coordinates: [ring] } } as never);
    assignment.set(code, `${x < 2 ? "AB" : "CD"}${y < 2 ? 1 : 2} ${(x % 2) + 1}`);
  }
  return { oas: features, assignment };
}
const TIERS = { tiers: [60_000, 30_000, 100], quantization: 1e5 } as const;

/** The directed edges of the rings that no ring of the other shapes runs the other way: their outer edge, as `from>to` of rounded points. */
function outerEdges(geometries: readonly (GeoJSON.Polygon | GeoJSON.MultiPolygon)[]): readonly string[] {
  const edges = new Set<string>();
  const at = (p: readonly number[]) => `${p[0]!.toFixed(2)} ${p[1]!.toFixed(2)}`;
  for (const g of geometries) for (const polygon of g.type === "Polygon" ? [g.coordinates] : g.coordinates) for (const ring of polygon) ring.slice(1).forEach((q, i) => edges.add(`${at(ring[i]!)}>${at(q)}`));
  return [...edges].filter((e) => !edges.has(e.split(">").toReversed().join(">"))).toSorted();
}

test("a district is made of the outer edges of its sectors, and the land of the union of the areas, at every tier", () => {
  const { oas, assignment } = jagged();
  const built = buildPostalTopology(oas, assignment, TIERS);
  checkPostal(oas, assignment, built);
  deepEqual(sharedEdgeProblems(built), []);
  const counts = [0, 1, 2].map((tier) => outerEdges([shapeAt(built, "land", "land", tier)]).length);
  ok(counts[0]! < counts[1]! && counts[1]! < counts[2]!, `every finer tier has more points: ${counts}`);
  for (const tier of [0, 1, 2]) {
    for (const [parent, child] of [["districts", "sectors"], ["areas", "districts"], ["land", "areas"]] as const) {
      for (const { code } of codesOf(built, parent)) {
        const members = codesOf(built, child).filter((p) => parent === "land" || p.parent === code).map((p) => shapeAt(built, child, p.code, tier));
        ok(members.length > 0, `${parent} ${code} has ${child}`);
        deepEqual(outerEdges([shapeAt(built, parent, code, tier)]), outerEdges(members), `tier ${tier}: ${parent} ${code} is the outer edge of its ${child}`);
      }
    }
  }
});

test("the shared-edge check fails when a district's arcs are not those of its sectors, or the land's not those of the areas", () => {
  const { oas, assignment } = jagged();
  const built = buildPostalTopology(oas, assignment, TIERS);
  const tampered = (name: string, change: (geometries: { arcs: number[][][] }[]) => void) => {
    const copy = JSON.parse(JSON.stringify(built)) as Topology;
    change((copy.objects[name] as unknown as { geometries: { arcs: number[][][] }[] }).geometries);
    return sharedEdgeProblems(copy);
  };
  match(tampered("districts", (g) => { g[0]!.arcs = g[1]!.arcs; }).join(), /districts AB1 is not made of the outer arcs of its sectors/);
  match(tampered("districts", (g) => { g[0]!.arcs[0]![0] = g[0]!.arcs[0]![0]!.slice(1); }).join(), /districts AB1 is not made/);
  match(tampered("land", (g) => { g[0]!.arcs = []; }).join(), /land land is not made of the outer arcs of its areas/);
  match(tampered("areas", (g) => { g[1]!.arcs = g[0]!.arcs; }).join(), /areas CD is not made/);
});

test("a group pinched at a point keeps both of its rings, and a hole left as a polygon of its own subtracts", () => {
  // Two squares touching only at a corner, one sector; and a donut OA whose hole is a separate, reverse-wound polygon filled by another OA.
  const square = (x: number, y: number, size: number, reverse = false): number[][] => {
    const ring = [[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]];
    return reverse ? ring.toReversed() : ring;
  };
  const pinched: Feature[] = [
    { type: "Feature", properties: { code: "E00000001" }, geometry: { type: "Polygon", coordinates: [square(0, 0, 10)] } },
    { type: "Feature", properties: { code: "E00000002" }, geometry: { type: "Polygon", coordinates: [square(10, 10, 10)] } },
    { type: "Feature", properties: { code: "E00000003" }, geometry: { type: "MultiPolygon", coordinates: [[square(100, 100, 30)], [square(110, 110, 10, true)]] } },
    { type: "Feature", properties: { code: "E00000004" }, geometry: { type: "Polygon", coordinates: [square(110, 110, 10)] } },
  ] as never;
  const assigned = majoritySectors(["E00000001", "E00000002", "E00000003", "E00000004"].map((oa) => ({ postcode: "AB1 1AA", oa })));
  const built = buildPostalTopology(pinched, assigned, FINE);
  checkPostal(pinched, assigned, built);
  close(area(shapeAt(built, "sectors", "AB1 1", 2)), 200 + 900);
});

test("the built data/postal.topo.json is shared edge by edge, at its real size", () => {
  const built = JSON.parse(readFileSync(new URL("../data/postal.topo.json", import.meta.url), "utf8")) as Topology;
  deepEqual(sharedEdgeProblems(built), []);
  for (const name of ["sectors", "districts", "areas", "land"]) ok(codesOf(built, name).length > 0, name);
  deepEqual(codesOf(built, "land"), [{ code: "land" }]);
  equal((built as unknown as { params: { tiers: number[] } }).params.tiers.length, 3);
});
