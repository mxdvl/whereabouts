import { deepEqual as assertEquals, throws } from "node:assert/strict";
import { test } from "node:test";
import { WardCode, LadCode } from "../src/codes.ts";
import { checkWardTopology, buildWardTopology, type WardFeature } from "./topology.ts";

const square = (code: string, x: number, y: number): WardFeature => ({
  type: "Feature",
  properties: {
    code: WardCode.parse(code),
    name: code,
    nameCy: undefined,
    lad: LadCode.parse("E09000012"),
    ladName: "Hackney",
  },
  geometry: {
    type: "Polygon",
    coordinates: [[[x, y], [x + 10, y], [x + 10, y + 10], [x, y + 10], [x, y]]],
  },
});

// A B   <- A and B share an edge; C touches B only at a corner; D is far away.
//   C
const WARDS = [
  square("E05000001", 0, 10),
  square("E05000002", 10, 10),
  square("E05000003", 20, 0),
  square("E05000004", 1000, 1000),
];

test("neighbours share a boundary, not just a corner", () => {
  const built = buildWardTopology(WARDS, [], { tiers: [0], quantization: 1e4 });
  const islands = checkWardTopology(built, WARDS.length);
  const neighbours = Object.fromEntries(
    // @ts-expect-error: reading our own stored shape
    built.objects.wards.geometries.map((g) => [g.properties.code, g.properties.neighbours]),
  );
  assertEquals(neighbours, {
    E05000001: ["E05000002"],
    E05000002: ["E05000001"],
    E05000003: [],
    E05000004: [],
  });
  assertEquals(islands, ["E05000003", "E05000004"]);
});

test("the checks catch a missing ward", () => {
  const built = buildWardTopology(WARDS, [], { tiers: [0], quantization: 1e4 });
  throws(() => checkWardTopology(built, WARDS.length + 1), /expected 5 wards, built 4/);
});
