/** The label rule: centred on its place, overflowing a little when free; moved only to clear another name and only inside its own place; otherwise off. */
import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { wardMapFor } from "./place-maps.ts";
import { contains, placeName, type Candidate } from "./place-map/names.ts";
import { textWidth } from "./render.ts";
import type { Polygon, Rect } from "./place-map/draw.ts";

const frame: Rect = { left: 0, top: 0, right: 800, bottom: 800 };
const box = (x0: number, y0: number, x1: number, y1: number): readonly Polygon[] => [
  [
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
      [x0, y0],
    ],
  ],
];
const candidate = (name: string, polys: readonly Polygon[], spot: readonly [number, number]): Candidate => ({ name, polys, spot, tone: "t" });
const centre = (r: Rect) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2] as const;

test("a name that fits is centred on its place", () => {
  const label = placeName(candidate("Camden", box(100, 100, 300, 200), [200, 150]), frame, [])!;
  assert.deepEqual(centre(label.box), [200, 150]);
});

test("a name wider than its shape, with its spot free, stays centred and overflows a little", () => {
  const wide = textWidth("Hackney Central", false);
  const label = placeName(candidate("Hackney Central", box(200, 100, 200 + wide * 0.8, 130), [200 + wide * 0.4, 115]), frame, [])!;
  assert.deepEqual(centre(label.box), [200 + wide * 0.4, 115]);
  assert.ok(label.box.right - label.box.left > wide * 0.8, "wider than the shape");
});

test("a name that would overlap another moves, but only to a spot inside its own place", () => {
  const own = box(100, 100, 400, 180);
  const taken = [{ left: 200, right: 300, top: 120, bottom: 160 }];
  const label = placeName(candidate("Dalston", own, [250, 140]), frame, taken)!;
  assert.ok(label !== undefined);
  assert.ok(contains(own, ...centre(label.box)), "its centre is inside its own place");
  assert.ok(label.box.right < 200 - 1 || label.box.left > 300 + 1 || label.box.bottom < 120 || label.box.top > 160, "clear of the other name");
});

test("a narrow strip never has its name dropped over its neighbours when it cannot get clear: it is left off", () => {
  const strip = box(300, 100, 312, 400);
  const taken = [{ left: 250, right: 370, top: 90, bottom: 410 }];
  assert.equal(placeName(candidate("De Beauvoir", strip, [306, 250]), frame, taken), undefined);
});

test("a narrow strip with free room is named over itself, in two lines if that helps", () => {
  const strip = box(300, 100, 330, 400);
  const label = placeName(candidate("De Beauvoir", strip, [315, 250]), frame, [])!;
  assert.ok(contains(strip, ...centre(label.box)));
});

test("De Beauvoir, a narrow ward, is named on its own area, with no leader or dot", () => {
  const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
  const svg = wardMapFor(geo, geo.wards.search("De Beauvoir", "Hackney")[0]!.code)!.svg;
  assert.match(svg, /font-weight="700"[^>]*>(<tspan[^>]*>)?De Beauvoir/);
  assert.doesNotMatch(svg, /<circle class="pt"|class="ln"/, "no leaders or dots on names");
});
