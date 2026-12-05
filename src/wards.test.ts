import { deepEqual as assertEquals, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { loadWards } from "./node.ts";
import { normalise } from "./wards.ts";

const index = loadWards();

test("the built data loads, with its vintage as a Temporal value", () => {
  equal(index.wards.length, 7596);
  equal(index.vintage.toString(), "2026-12");
  ok(index.attribution.some((line) => line.includes("Open Government Licence")));
});

test("names normalise", () => {
  equal(normalise("St. Mary's"), "st mary s");
  equal(normalise("Norham & Islandshires"), "norham and islandshires");
  equal(normalise("Dyfnant a Chilâ"), normalise("  dyfnant   A chila "));
});

test("Hackney Wick: the golden case", () => {
  const [ward, ...rest] = index.search("hackney wick");
  equal(rest.length, 0);
  equal(ward?.code, "E05009374");
  assertEquals(
    ward?.neighbours.map((code) => index.get(code)?.name),
    ["Bow East", "Homerton", "King's Park", "Victoria", "Leyton", "Stratford Olympic Park"],
  );
});

test("ambiguous names need an authority; Welsh names work", () => {
  ok(index.search("Abbey").length > 5);
  equal(index.search("Abbey", "Barking and Dagenham").length, 1);
  // Welsh name, with a circumflex the query leaves out:
  equal(index.search("Dyfnant a Chila")[0]?.name, "Dunvant and Killay");
});

test("neighbour links are symmetric and outlines decode to BNG metres", () => {
  for (const ward of index.wards) {
    for (const other of ward.neighbours) ok(index.get(other)?.neighbours.includes(ward.code), `${ward.code} <-> ${other}`);
  }
  const { geometry } = index.outline(index.search("hackney wick")[0]!.code);
  const [easting, northing] = (geometry.type === "Polygon" ? geometry.coordinates[0]![0] : geometry.coordinates[0]![0]![0])!;
  ok(easting! > 530_000 && easting! < 540_000, `easting ${easting}`);
  ok(northing! > 180_000 && northing! < 190_000, `northing ${northing}`);
});
