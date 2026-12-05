import assert from "node:assert/strict";
import { test } from "node:test";
import { labelPoint } from "./render.ts";

const poly = (...ring: [number, number][]): GeoJSON.Polygon => ({ type: "Polygon", coordinates: [[...ring, ring[0]!]] });

test("a rectangle is labelled at its centre", () => {
  const [x, y] = labelPoint(poly([0, 0], [1000, 0], [1000, 400], [0, 400]));
  assert.equal(x, 500);
  assert.equal(y, 200);
});

test("an off-centre centroid is moved to the middle of the span", () => {
  // A triangle: the centroid is not midway between its sides at that height.
  const [x, y] = labelPoint(poly([0, 0], [2000, 0], [0, 1000]));
  const half = (2000 * (1 - y / 1000)) / 2;
  assert.ok(Math.abs(x - half) < 1e-6, `x ${x}, expected ${half}`);
});

test("a nearby wider row beats the centroid's row", () => {
  // A wide bar (y 0..300) with a narrow tall neck above; the centroid sits in the bar,
  // but rows 100 m up or down are equally wide, so the label stays at the widest row.
  const [x, y] = labelPoint(poly([0, 0], [3000, 0], [3000, 300], [1600, 300], [1600, 2000], [1400, 2000], [1400, 300], [0, 300]));
  assert.ok(y <= 300 && y >= 0, `y ${y}`);
  assert.equal(x, 1500);
});

test("a C shape is not labelled in the gap", () => {
  // The centroid of a C lies in its opening; the label must land inside the shape.
  const c = poly([0, 0], [3000, 0], [3000, 500], [500, 500], [500, 2500], [3000, 2500], [3000, 3000], [0, 3000]);
  const [x, y] = labelPoint(c);
  const inside = (px: number, py: number) => px >= 0 && px <= 3000 && py >= 0 && py <= 3000 && !(px > 500 && py > 500 && py < 2500);
  assert.ok(inside(x, y), `${x},${y}`);
});

test("holes are not part of a span", () => {
  const outline: GeoJSON.Polygon = {
    type: "Polygon",
    coordinates: [
      [[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]],
      [[400, 400], [600, 400], [600, 600], [400, 600], [400, 400]],
    ],
  };
  const [x, y] = labelPoint(outline);
  assert.ok(!(x > 400 && x < 600 && y > 400 && y < 600), `${x},${y}`);
});

test("areas with an href become links around their shape; the PNG still renders", async () => {
  const { renderNeighbourMap } = await import("./render.ts");
  const { toPng } = await import("./png.ts");
  const svg = renderNeighbourMap({
    title: "T",
    subtitle: "S",
    focus: { name: "Focus", outline: poly([0, 0], [100, 0], [100, 100], [0, 100]) },
    neighbours: [{ name: "A & B", href: "/wards/E05000001", outline: poly([100, 0], [200, 0], [200, 100], [100, 100]) }],
    attribution: [],
  });
  assert.match(svg, /<a href="\/wards\/E05000001" aria-label="A &amp; B"><path /);
  assert.equal(svg.match(/<a /g)?.length, 1);
  assert.ok(toPng(svg).length > 1000);
});
