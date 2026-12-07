import { deepEqual, equal, throws } from "node:assert/strict";
import { test } from "node:test";
import type { Feature } from "./geo.ts";
import { areaOf, checkPostal, dissolvePostal, majoritySectors, POSTAL_LEVELS, simplifiedPostal } from "./postal.ts";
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

test("OAs dissolve into sectors, districts and areas that each cover the same ground", () => {
  const assigned = majoritySectors(rows);
  const shapes = dissolvePostal(oas, assigned);
  checkPostal(oas, assigned, shapes);
  deepEqual(shapes.sectors.map((s) => s.properties.code), ["AB1 1", "AB1 2", "AB2 1", "C1 1"]);
  deepEqual(shapes.districts.map((s) => s.properties.code), ["AB1", "AB2", "C1"]);
  deepEqual(shapes.areas.map((s) => s.properties.code), ["AB", "C"]);
  equal(shapes.sectors[0]!.properties.parent, "AB1");
  equal(shapes.districts[0]!.properties.parent, "AB");
  equal(area(shapes.sectors[0]!.geometry), 200);
  equal(area(shapes.districts[0]!.geometry), 300);
  equal(area(shapes.areas[0]!.geometry), 400);
  // Adjacent OAs dissolve into one ring: no sliver, no internal boundary.
  const { geometry } = shapes.areas[0]!;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  equal(polygons.length, 1);
  equal(polygons[0]!.length, 1);
});

test("the checks catch an assigned OA with no boundary", () => {
  const assigned = majoritySectors([...rows, { postcode: "AB3 1AA", oa: "E00000099" }]);
  throws(() => checkPostal(oas, assigned, dissolvePostal(oas, assigned)), /no boundary/);
});

test("each level simplifies into a topology of its own", () => {
  const shapes = dissolvePostal(oas, majoritySectors(rows));
  for (const level of POSTAL_LEVELS) equal(simplifiedPostal(level, shapes[level]).type, "Topology");
  equal(areaOf("EC1A"), "EC");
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
  const shapes = dissolvePostal(pinched, assigned);
  checkPostal(pinched, assigned, shapes);
  equal(area(shapes.sectors[0]!.geometry), 200 + 900);
});
