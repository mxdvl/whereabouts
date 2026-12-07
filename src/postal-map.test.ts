import { strict as assert } from "node:assert";
import test from "node:test";
import type { Feature } from "../pipeline/geo.ts";
import { dissolvePostal, majoritySectors } from "../pipeline/postal.ts";
import { pathFor, type Place } from "./places.ts";
import { packedFromJson } from "./arcs.ts";
import { decodePostal, postalInputFor, postalMapSvg, type PostalShapes } from "./postal-map.ts";
import { simplifiedPostal } from "../pipeline/postal.ts";

const oa = (code: string, x: number, y: number): Feature => ({
  type: "Feature", properties: { code },
  geometry: { type: "Polygon", coordinates: [[[x * 400, y * 400], [x * 400, y * 400 + 400], [x * 400 + 400, y * 400 + 400], [x * 400 + 400, y * 400], [x * 400, y * 400]]] },
});
const oas = [oa("E00000001", 0, 0), oa("E00000002", 1, 0), oa("E00000003", 2, 0), oa("E00000004", 3, 0)];
const rows = [
  { postcode: "AB1 1AA", oa: "E00000001" }, { postcode: "AB1 1AB", oa: "E00000002" }, { postcode: "AB1 2AA", oa: "E00000003" }, { postcode: "AB2 1AA", oa: "E00000004" },
];
const built = dissolvePostal(oas, majoritySectors(rows));
const shapes: PostalShapes = {
  sectors: built.sectors.map((s) => ({ code: s.properties.code, ...(s.properties.parent === undefined ? {} : { parent: s.properties.parent }), outline: s.geometry })),
  districts: built.districts.map((s) => ({ code: s.properties.code, ...(s.properties.parent === undefined ? {} : { parent: s.properties.parent }), outline: s.geometry })),
  areas: built.areas.map((s) => ({ code: s.properties.code, outline: s.geometry })),
};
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

test("the files the pipeline writes decode to the same shapes", () => {
  const files = Object.fromEntries((["sectors", "districts", "areas"] as const).map((level) => [level, JSON.parse(JSON.stringify(simplifiedPostal(level, built[level])))])) as Record<"sectors" | "districts" | "areas", unknown>;
  const decoded = decodePostal(Object.fromEntries(Object.entries(files).map(([level, json]) => [level, packedFromJson(json)])) as never);
  assert.deepEqual(decoded.sectors.map((s) => s.code), ["AB1 1", "AB1 2", "AB2 1"]);
  assert.equal(decoded.sectors[0]!.parent, "AB1");
});
