import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type Geography } from "./places.ts";
import { placeMapFor } from "./place-maps.ts";

const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("administrative maps retain collision-aware names and links", () => {
  const map = placeMapFor(geo, at("authority", "E06000043"), { embedded: true })!;
  assert.ok(map.svg.includes("Brighton"));
  assert.ok(map.svg.includes('href="/administrative/'));
  assert.ok(!map.svg.includes('class="mk"'));
});

test("postal maps are intentionally empty until OA-derived outlines exist", () => {
  for (const [level, code] of [["area", "HP"], ["district", "HP10"], ["sector", "HP10 8"]] as const)
    assert.equal(placeMapFor(geo, at(level, code)), undefined);
});
