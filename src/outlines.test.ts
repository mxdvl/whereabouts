/** The dissolved outlines on real data, offline: every place is there, nothing is empty, the levels partition. */
import { equal, ok } from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";
import { WardCode } from "./codes.ts";
import { ADMINISTRATIVE, dataFilesOf } from "./data-files.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";

const outlines = loadOutlines();
const wards = loadWards();
const { hierarchy } = openPostcodes();
const FILE = new URL(`../${dataFilesOf(ADMINISTRATIVE).topology}`, import.meta.url);

/** Shoelace area of a polygon's rings (holes subtract), in m². */
function area(geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon): number {
  const ring = (r: readonly (readonly number[])[]) => Math.abs(r.slice(1).reduce((sum, [x1, y1], i) => sum + (r[i]![0]! * y1! - x1! * r[i]![1]!), 0)) / 2;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  return polygons.reduce((sum, [outer, ...holes]) => sum + ring(outer!) - holes.reduce((h, hole) => h + ring(hole), 0), 0);
}
const total = (list: readonly { outline: GeoJSON.Polygon | GeoJSON.MultiPolygon }[]) => list.reduce((sum, s) => sum + area(s.outline), 0);

test("every authority, region and nation is present with a real geometry", () => {
  const lads = new Set(wards.wards.map((w) => w.lad));
  equal(outlines.all("authority").length, lads.size);
  for (const lad of lads) ok(outlines.get("authority", lad), `authority ${lad}`);
  for (const code of hierarchy.regions.keys()) ok(outlines.get("region", code), `region ${code}`);
  for (const code of hierarchy.nations.keys()) ok(outlines.get("nation", code), `nation ${code}`);
  for (const level of ["authority", "region", "nation"] as const) {
    for (const shape of outlines.all(level)) ok(shape.outline.coordinates.length > 0 && area(shape.outline) > 0, `${level} ${shape.code} is empty`);
  }
});

test("wards partition into authorities, authorities into regions, regions and Wales into nations", () => {
  for (const ward of wards.wards) ok(outlines.get("authority", ward.lad), `${ward.code} has no authority`);
  for (const shape of outlines.all("authority")) {
    equal(shape.parent, hierarchy.authorities.get(shape.code), `parent of ${shape.code}`);
    ok(outlines.get("region", shape.parent!) ?? outlines.get("nation", shape.parent!), `${shape.code} has no region or nation`);
  }
  for (const shape of outlines.all("region"))
    equal(
      shape.parent,
      [...hierarchy.nations.keys()].find((n) => n[0] === shape.code[0]),
    );
  // Coarser maps keep fewer points, so the levels agree on area only to within the detail kept.
  const near = (a: number, b: number) => Math.abs(a - b) / b < 0.01;
  const wales = outlines.all("authority").filter((s) => s.parent![0] === "W");
  ok(near(total(outlines.all("region")) + total(wales), total(outlines.all("nation"))), "regions and Wales cover the nations");
  ok(near(total(outlines.all("authority")), total(outlines.all("nation"))), "authorities cover the nations");
  for (const region of outlines.all("region")) {
    ok(near(total(outlines.all("authority").filter((s) => s.parent === region.code)), area(region.outline)), `authorities make up ${region.code}`);
  }
});

function arcsOf(value: unknown, into = new Set<number>()): Set<number> {
  if (Array.isArray(value)) for (const child of value) arcsOf(child, into);
  else if (typeof value === "number") into.add(value < 0 ? ~value : value);
  return into;
}

test("every level is made of the ward arcs, so edges coincide at every precision", () => {
  const topology = JSON.parse(readFileSync(FILE, "utf8")) as { objects: Record<string, { geometries: { arcs: unknown }[] }> };
  const used = (name: string) => arcsOf(topology.objects[name]!.geometries.map((g) => g.arcs));
  const wardArcs = used("wards");
  for (const name of ["authorities", "regions", "nations"]) for (const arc of used(name)) ok(wardArcs.has(arc), `${name} arc ${arc} is not a ward arc`);
  const authorityArcs = used("authorities");
  for (const name of ["regions", "nations"]) for (const arc of used(name)) ok(authorityArcs.has(arc), `${name} arc ${arc} is not an authority arc`);
});

test("the shared topology stays within the size budget", () => {
  const bytes = statSync(FILE).size;
  ok(bytes < 12_000_000, `${bytes} bytes`);
});

test("at one tier an authority's outline is the outer edge of its wards: every point of it is a point of a ward", () => {
  const hackney = "E09000012";
  for (const tier of [2, 3]) {
    const points = new Set<string>();
    for (const ward of wards.wards.filter((w) => w.lad === hackney)) {
      const g = wards.outline(ward.code, tier).geometry;
      for (const polygon of g.type === "Polygon" ? [g.coordinates] : g.coordinates) for (const ring of polygon) for (const [x, y] of ring) points.add(`${x},${y}`);
    }
    const g = outlines.get("authority", hackney, tier)!.outline;
    for (const polygon of g.type === "Polygon" ? [g.coordinates] : g.coordinates) for (const ring of polygon) for (const [x, y] of ring) ok(points.has(`${x},${y}`), `tier ${tier}: ${x},${y}`);
  }
  ok(wards.outline(WardCode.parse("E05009374"), 2).geometry.coordinates.flat(2).length <= wards.outline(WardCode.parse("E05009374")).geometry.coordinates.flat(2).length);
});
