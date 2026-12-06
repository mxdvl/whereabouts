import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { placeAt, type Geography } from "./places.ts";

const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("administrative map output is deterministic", () => {
  const target = at("region", "E12000008");
  assert.equal(placeMapFor(geo, target)!.svg, placeMapFor(geo, target)!.svg);
  assert.ok(indexMap(geo, "nations")?.svg.includes("<svg"));
});

test("postal pages and their index have one explicit empty map extension point", () => {
  assert.equal(indexMap(geo, "areas"), undefined);
  assert.equal(placeMapFor(geo, at("area", "BN")), undefined);
  assert.equal(placeMapFor(geo, at("district", "BN1")), undefined);
  assert.equal(placeMapFor(geo, at("sector", "BN1 1")), undefined);
});
