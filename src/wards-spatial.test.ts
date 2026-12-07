import assert from "node:assert/strict";
import { test } from "node:test";
import { WardCode } from "./codes.ts";
import { neighbouringWards } from "./queries.ts";
import { loadWards } from "./node.ts";

const index = loadWards();
const hackneyWick = WardCode.parse("E05009374");

test("intersecting: a box around a ward finds the ward and every neighbour", () => {
  const ward = index.get(hackneyWick)!;
  const ring = index.outline(hackneyWick).geometry;
  const points = (ring.type === "Polygon" ? [ring.coordinates] : ring.coordinates).flatMap((polygon) => polygon[0]!);
  const bounds = {
    minE: Math.min(...points.map(([e]) => e!)), maxE: Math.max(...points.map(([e]) => e!)),
    minN: Math.min(...points.map(([, n]) => n!)), maxN: Math.max(...points.map(([, n]) => n!)),
  };
  const codes = new Set(index.intersecting(bounds).map((w) => w.code));
  assert.ok(codes.has(hackneyWick));
  for (const neighbour of ward.neighbours) assert.ok(codes.has(neighbour), neighbour);
  assert.ok(codes.size < 40, `${codes.size} wards for one ward's box`);
});

test("intersecting: a box in the sea finds nothing", () => {
  assert.deepEqual(index.intersecting({ minE: 900_000, maxE: 910_000, minN: 100_000, maxN: 110_000 }), []);
});

test("the map draws other wards as thin outlines, never the ward or its neighbours twice", () => {
  const { svg } = neighbouringWards(index, "E05009374", undefined);
  assert.ok(svg !== undefined);
  const outlines = svg.match(/<g class="cx" fill="none"[^>]*>(.*?)<\/g>/s)![1]!.match(/<path /g)!.length;
  assert.ok(outlines > 0);
  const ward = index.get(hackneyWick)!;
  // The ward, its neighbours and every other ward of its authority, each drawn once.
  const drawn = new Set([...ward.neighbours, ...index.wards.filter((w) => w.lad === ward.lad && w.code !== ward.code).map((w) => w.code)]);
  assert.equal(svg.match(/fill-rule="evenodd"/g)!.length, 2 + drawn.size); // the selected ward: a fill and a boundary
});
