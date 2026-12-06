import { throws, equal } from "node:assert/strict";
import { test } from "node:test";
import { topology } from "topojson-server";
import { area, checkOutlines, dissolve, type OutlineInput } from "./outlines.ts";

const square = (code: string, lad: string, x: number, y: number) => ({
  type: "Feature" as const,
  properties: { code, lad },
  geometry: { type: "Polygon" as const, coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]].toReversed()] },
});
// Two English wards in two authorities of one region, and one Welsh ward.
const wards = topology({ wards: { type: "FeatureCollection", features: [square("E05000001", "E06000001", 0, 0), square("E05000002", "E06000002", 10, 0), square("W05000001", "W06000001", 100, 0)] } } as never);
const input: OutlineInput = {
  wards,
  authorities: { E06000001: "E12000001", E06000002: "E12000001", W06000001: "W92000004" },
  regions: { E12000001: "North East" },
  nations: { E92000001: "England", W92000004: "Wales" },
};

test("wards dissolve into authorities, regions and nations that partition", () => {
  const shapes = dissolve(input);
  checkOutlines(input, shapes);
  equal(shapes.authorities.length, 3);
  equal(area(shapes.regions[0]!.geometry), 200);
  equal(area(shapes.nations.find((n) => n.properties.code === "E92000001")!.geometry), 200);
  equal(shapes.authorities.find((a) => a.properties.code === "W06000001")!.properties.parent, "W92000004");
});

test("an authority missing from the manifest is an error", () => {
  throws(() => dissolve({ ...input, authorities: { E06000001: "E12000001" } }), /not in the postcode manifest/);
});
