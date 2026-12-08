import assert, { deepEqual, equal } from "node:assert/strict";
import test from "node:test";
import type { Feature } from "../pipeline/geo.ts";
import { buildPostalTopology, majoritySectors } from "../pipeline/postal.ts";
import { pathFor, type Place } from "./places.ts";
import { packedFromJson } from "./arcs.ts";
import { decodePostal, postalInputFor, postalMapSvg, POSTAL_TIER_OF } from "./postal-map.ts";

const oa = (code: string, x: number, y: number): Feature => ({
  type: "Feature", properties: { code },
  geometry: { type: "Polygon", coordinates: [[[x * 400, y * 400], [x * 400, y * 400 + 400], [x * 400 + 400, y * 400 + 400], [x * 400 + 400, y * 400], [x * 400, y * 400]]] },
});
const oas = [oa("E00000001", 0, 0), oa("E00000002", 1, 0), oa("E00000003", 2, 0), oa("E00000004", 3, 0)];
const rows = [
  { postcode: "AB1 1AA", oa: "E00000001" }, { postcode: "AB1 1AB", oa: "E00000002" }, { postcode: "AB1 2AA", oa: "E00000003" }, { postcode: "AB2 1AA", oa: "E00000004" },
];
const file = JSON.parse(JSON.stringify(buildPostalTopology(oas, majoritySectors(rows), { tiers: [10, 5, 1], quantization: 1e5 }))) as unknown;
const shapes = decodePostal(packedFromJson(file));
const place = (level: Place["level"], code: string): Place => ({ level, code, name: code, path: pathFor(level, code) });
const options = { attribution: ["Source: ONS"], vintage: "2021" } as const;
const dots = [[100, 100], [200, 300], [500, 200]] as const;

test("a district map draws its sectors as named links to postal pages; no markers, no dots", () => {
  const svg = postalMapSvg(shapes, place("district", "AB1"), { ...options, postcodes: dots })!;
  assert.match(svg, /<a id="p\d+" href="\/postal\/ab1-1" aria-label="AB1 1··">/);
  assert.match(svg, /<a id="p\d+" href="\/postal\/ab1-2"/);
  assert.ok(!svg.includes('class="mk"') && !svg.includes("<circle"), "no identity circles or pills");
  assert.ok(!svg.includes('class="ink"'), "dots only on the sector view");
});

test("an area map draws its districts, and no dots", () => {
  const svg = postalMapSvg(shapes, place("area", "AB"), { ...options, postcodes: dots })!;
  assert.match(svg, /href="\/postal\/ab1"/);
  assert.match(svg, /href="\/postal\/ab2"/);
  assert.ok(!svg.includes('class="ink"'));
});

test("the sector view has tiny, unlabelled postcode dots that are not links", () => {
  const svg = postalMapSvg(shapes, place("sector", "AB1 1"), { ...options, postcodes: dots })!;
  const dotPath = /<path class="ink" d="([^"]*)"[^>]*pointer-events="none"\/>/.exec(svg);
  assert.ok(dotPath, "a dots path");
  assert.equal((dotPath![1]!.match(/M/g) ?? []).length, 3);
  assert.ok(!/<a [^>]*>(?:(?!<\/a>)[\s\S])*class="ink"/.test(svg), "dots are outside every link");
  assert.ok(!/<text[^>]*>[^<]*AB1 1A/.test(svg), "dots carry no text");
});

test("an unknown outline draws nothing", () => {
  assert.equal(postalInputFor(shapes, place("sector", "ZZ9 9"), options), undefined);
  assert.equal(postalInputFor(shapes, place("ward", "E05000001"), options), undefined);
});

test("the file the pipeline writes decodes to the same shapes, each map at its own tier", () => {
  deepEqual(shapes.all("sectors", 2).map((s) => s.code), ["AB1 1", "AB1 2", "AB2 1"]);
  equal(shapes.all("sectors", 2)[0]!.parent, "AB1");
  deepEqual(shapes.within("districts", "AB", 1).map((s) => s.code), ["AB1", "AB2"]);
  equal(shapes.get("areas", "AB", 0)!.outline.type, "MultiPolygon");
  equal(shapes.land(2).type, "MultiPolygon");
});

test("every level and the land of a map are drawn at the tier of the map", () => {
  for (const level of ["area", "district", "sector"] as const) {
    const input = postalInputFor(shapes, place(level, level === "area" ? "AB" : level === "district" ? "AB1" : "AB1 1"), options)!;
    const tier = POSTAL_TIER_OF[level];
    const drawn = [input.selected!, ...(input.parent === undefined ? [] : [input.parent]), ...input.ground, ...(input.siblings ?? [])];
    for (const s of drawn) equal(s.shape!.tier, tier, `${level}: ${s.shape!.level} ${s.shape!.code}`);
    equal(input.landTier, tier);
    equal(input.landCode, "postal");
  }
});
