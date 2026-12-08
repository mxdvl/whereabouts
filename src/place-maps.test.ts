import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { placeAt, type ShapedGeography } from "./places.ts";

const geo: ShapedGeography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("administrative map output is deterministic", () => {
  const target = at("region", "E12000008");
  assert.equal(placeMapFor(geo, target)!.svg, placeMapFor(geo, target)!.svg);
  assert.ok(indexMap(geo, "nations")?.svg.includes("<svg"));
});

test("the postal areas index has no map", () => {
  assert.equal(indexMap(geo, "areas"), undefined);
});
