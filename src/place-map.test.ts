import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type ShapedGeography } from "./places.ts";
import { placeMapFor } from "./place-maps.ts";

const geo: ShapedGeography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("administrative maps retain collision-aware names and links", () => {
  const map = placeMapFor(geo, at("authority", "E06000043"), { embedded: true })!;
  assert.ok(map.svg.includes("Brighton"));
  assert.ok(map.svg.includes('href="/administrative/'));
  assert.ok(!map.svg.includes('class="mk"'));
});

test("postal maps need the built shapes; with them every level is drawn, dots on the sector view only", () => {
  for (const [level, code] of [
    ["area", "HP"],
    ["district", "HP10"],
    ["sector", "HP10 8"],
  ] as const)
    assert.equal(placeMapFor(geo, at(level, code)), undefined, "no shapes loaded, no map");
  const postal = loadPostal();
  if (postal === undefined) return; // data/postal/ is built by `mise run data -- postal`
  const withPostal = { ...geo, postal };
  const draw = (level: "area" | "district" | "sector", code: string) => placeMapFor(withPostal, at(level, code))!;
  const [area, district, sector] = [draw("area", "HP"), draw("district", "HP10"), draw("sector", "HP10 8")] as const;
  assert.ok(area.svg.includes('href="/postal/hp10"'));
  assert.ok(district.svg.includes('href="/postal/hp10-8"'));
  assert.ok(!area.svg.includes('class="ink"') && !district.svg.includes('class="ink"'));
  assert.ok(sector.svg.includes('class="ink"'));
});

/** Segment lengths of a ring written `M x y L x y ... Z`, with the one that closes it last. */
function drawnSegments(d: string): readonly (readonly number[])[] {
  return d
    .split("M")
    .filter(Boolean)
    .map((ring) => {
      const points = ring
        .replace("Z", "")
        .split("L")
        .map((p) => p.split(" ").map(Number) as [number, number]);
      return points.map((a, i) => Math.hypot(a[0] - points[(i + 1) % points.length]![0], a[1] - points[(i + 1) % points.length]![1]));
    });
}

test("no drawn segment is longer than the longest of the source shape: rings close, nothing is joined across the map", () => {
  const shapes = [
    ["region", "E12000008"],
    ["nation", "E92000001"],
    ["nation", "W92000004"],
    ["region", "E12000007"],
    ["authority", "E06000043"],
    ["authority", "E06000046"],
  ] as const;
  for (const [level, code] of shapes) {
    // The data: every ring closes (within the rounding of the source), and no edge, the closing one included, is a leap.
    const outline = geo.outlines!.get(level, code)!.outline;
    for (const polygon of outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates)
      for (const ring of polygon) {
        const [first, last] = [ring[0]!, ring.at(-1)!];
        assert.ok(Math.hypot(first[0]! - last[0]!, first[1]! - last[1]!) < 25, `${code}: a ring does not close`);
      }
    // The drawing: each ring's longest edge, the closing one included, is one the source ring has (up to the pixel thinning).
    const svg = placeMapFor(geo, at(level, code), {})!.svg;
    const boundary = [...svg.matchAll(/<path d="([^"]+)" class="sl"/g)].map((m) => m[1]!).join("");
    assert.notEqual(boundary, "", code);
    for (const segments of drawnSegments(boundary)) {
      const closing = segments.at(-1)!;
      const longest = Math.max(...segments.slice(0, -1), 0);
      assert.ok(closing <= Math.max(longest, 10), `${code}: a ring closes with a ${closing.toFixed(0)} px line, its longest edge is ${longest.toFixed(0)} px`);
    }
  }
});

test("South East England, by name: its ring closes and its drawn boundary has no diagonal across the map (the coast was once joined across the Thames estuary)", () => {
  const southEast = geo.outlines!.all("region").find((r) => at("region", r.code).name === "South East");
  assert.ok(southEast, "the region is found by its name");
  const svg = placeMapFor(geo, at("region", southEast.code), {})!.svg;
  const boundary = [...svg.matchAll(/<path d="([^"]+)" class="sl"/g)].map((m) => m[1]!).join("");
  assert.notEqual(boundary, "");
  const longestSource = Math.max(
    ...(southEast.outline.type === "Polygon" ? [southEast.outline.coordinates] : southEast.outline.coordinates).flatMap((polygon) =>
      polygon.flatMap((ring) => ring.slice(1).map((p, i) => Math.hypot(p[0]! - ring[i]![0]!, p[1]! - ring[i]![1]!))),
    ),
  );
  for (const segments of drawnSegments(boundary)) {
    // 800 px for a region about 250 km across: no drawn edge may be longer than the longest real one (in px) plus the thinning.
    const longest = Math.max(...segments);
    assert.ok(longest < (longestSource / 250_000) * 800 + 12, `a ${longest.toFixed(0)} px edge (the longest source edge is ${(longestSource / 1000).toFixed(1)} km)`);
  }
});
