/** The dissolved outlines on real data, offline: every place is there, nothing is empty, the levels partition. */
import { equal, ok } from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { area } from "../pipeline/outlines.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";

const outlines = loadOutlines();
const wards = loadWards();
const { hierarchy } = openPostcodes();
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
  for (const shape of outlines.all("region")) equal(shape.parent, [...hierarchy.nations.keys()].find((n) => n[0] === shape.code[0]));
  // The simplification is per level, so the levels agree on area only to within the detail kept.
  const near = (a: number, b: number) => Math.abs(a - b) / b < 0.01;
  const wales = outlines.all("authority").filter((s) => s.parent![0] === "W");
  ok(near(total(outlines.all("region")) + total(wales), total(outlines.all("nation"))), "regions and Wales cover the nations");
  ok(near(total(outlines.all("authority")), total(outlines.all("nation"))), "authorities cover the nations");
  for (const region of outlines.all("region")) {
    ok(near(total(outlines.all("authority").filter((s) => s.parent === region.code)), area(region.outline)), `authorities make up ${region.code}`);
  }
});

test("the outline files stay within the size budget", () => {
  const bytes = ["nations", "regions", "authorities"].reduce((sum, name) => sum + statSync(new URL(`../data/outlines/${name}.topojson`, import.meta.url)).size, 0);
  ok(bytes < 600_000, `${bytes} bytes`);
});
