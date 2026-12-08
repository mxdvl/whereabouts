import assert from "node:assert/strict";
import { test } from "node:test";
import { WardCode } from "./codes.ts";
import { wardMapFor } from "./place-maps.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";

const index = loadWards();
const hackneyWick = WardCode.parse("E05009374");

test("intersecting: a box around a ward finds the ward and every neighbour", () => {
  const ward = index.get(hackneyWick)!;
  const ring = index.outline(hackneyWick).geometry;
  const points = (ring.type === "Polygon" ? [ring.coordinates] : ring.coordinates).flatMap((polygon) => polygon[0]!);
  const bounds = {
    minE: Math.min(...points.map(([e]) => e!)),
    maxE: Math.max(...points.map(([e]) => e!)),
    minN: Math.min(...points.map(([, n]) => n!)),
    maxN: Math.max(...points.map(([, n]) => n!)),
  };
  const codes = new Set(index.intersecting(bounds).map((w) => w.code));
  assert.ok(codes.has(hackneyWick));
  for (const neighbour of ward.neighbours) assert.ok(codes.has(neighbour), neighbour);
  assert.ok(codes.size < 40, `${codes.size} wards for one ward's box`);
});

test("intersecting: a box in the sea finds nothing", () => {
  assert.deepEqual(index.intersecting({ minE: 900_000, maxE: 910_000, minN: 100_000, maxN: 110_000 }), []);
});

test("the map draws every ward in view once: the ward selected, its authority's wards as siblings, the rest as plain ground", () => {
  const svg = wardMapFor({ wards: index, postcodes: openPostcodes(), outlines: loadOutlines() }, WardCode.parse("E05009374"), { embedded: true })!.svg;
  const hrefs = [...svg.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]!);
  assert.equal(new Set(hrefs).size, hrefs.length, "no ward is drawn twice");
  assert.ok(!hrefs.some((h) => h.includes(hackneyWick)), "the selected ward is not a link to itself");
  const ward = index.get(hackneyWick)!;
  const siblings = svg.match(/class="sb"/g)!.length;
  assert.ok(siblings > 0 && siblings < index.wards.filter((w) => w.lad === ward.lad).length, "siblings are those of Hackney in view");
  assert.ok(svg.match(/class="ot"/g)!.length > 0, "wards of other authorities in view are plain ground");
  assert.equal(svg.match(/class="sel"/g)!.length, 1);
});
