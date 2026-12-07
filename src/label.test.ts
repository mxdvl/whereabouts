import assert from "node:assert/strict";
import { test } from "node:test";
import { bestPlace, labelSpot } from "./render.ts";
import { PALETTE } from "./theme.ts";

function poly(...ring: [number, number][]): GeoJSON.Polygon {
  return { type: "Polygon", coordinates: [[...ring, ring[0]!]] };
}

function labelPoint(outline: GeoJSON.Polygon): readonly [number, number] {
  const { x, y } = labelSpot(outline);
  return [x, y];
}

test("a rectangle is labelled at its centre", () => {
  const [x, y] = labelPoint(poly([0, 0], [1000, 0], [1000, 400], [0, 400]));
  assert.equal(x, 500);
  assert.equal(y, 200);
});

test("the pole of a triangle is its incentre, the centre of the biggest circle", () => {
  const ring = poly([0, 0], [2000, 0], [0, 1000]).coordinates;
  const inradius = (2000 + 1000 - Math.hypot(2000, 1000)) / 2;
  const pole = bestPlace(ring, 0, 1);
  assert.ok(Math.abs(pole.x - inradius) < 5 && Math.abs(pole.y - inradius) < 5, `${pole.x},${pole.y}`);
  assert.ok(Math.abs(pole.room - inradius) < 2);
});

test("a pull towards the centroid keeps the label nearer the middle than the pole is, at some cost in room", () => {
  const ring = poly([0, 0], [4000, 0], [4000, 1000], [1000, 1000], [1000, 3000], [0, 3000]).coordinates;
  const centroidX = 1500, centroidY = 1000; // an L of two rectangles: 4000x1000 and 1000x2000
  const pole = bestPlace(ring, 0, 1);
  const pulled = bestPlace(ring, 0.6, 1);
  const distance = (p: { x: number; y: number }) => Math.hypot(p.x - centroidX, p.y - centroidY);
  assert.ok(distance(pulled) <= distance(pole), `pulled ${distance(pulled)} vs pole ${distance(pole)}`);
  assert.ok(pulled.room <= pole.room + 1);
});

test("the answer is deterministic", () => {
  const outline = poly([0, 0], [3000, 0], [3000, 500], [500, 500], [500, 2500], [3000, 2500], [3000, 3000], [0, 3000]);
  assert.deepEqual(labelSpot(outline), labelSpot(structuredClone(outline)));
});

test("a bulb with a short neck is labelled in the bulb, at the middle", () => {
  const bulb = poly([0, 0], [3000, 0], [3000, 1000], [1600, 1000], [1600, 2000], [1400, 2000], [1400, 1000], [0, 1000]);
  const { x, y } = labelSpot(bulb);
  assert.ok(y > 300 && y < 700, `y ${y}`);
  assert.ok(Math.abs(x - 1500) < 50, `x ${x}`);
});

test("a C shape is not labelled in the gap", () => {
  // The centroid of a C lies in its opening; the label must land inside the shape.
  const c = poly([0, 0], [3000, 0], [3000, 500], [500, 500], [500, 2500], [3000, 2500], [3000, 3000], [0, 3000]);
  const [x, y] = labelPoint(c);
  function inside(px: number, py: number): boolean {
    return px >= 0 && px <= 3000 && py >= 0 && py <= 3000 && !(px > 500 && py > 500 && py < 2500);
  }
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
    neighbours: [{ name: "A & B", href: "/administrative/E05000001", outline: poly([100, 0], [200, 0], [200, 100], [100, 100]) }],
    attribution: [],
  });
  assert.match(svg, /<a href="\/administrative\/E05000001" aria-label="A &amp; B"><title>A &amp; B<\/title><path /);
  assert.equal(svg.match(/<a /g)?.length, 1);
  assert.ok(toPng(svg).length > 1000);
});

test("a name that fits stays on one line; one that crowds its area splits at the space nearest the middle", async () => {
  const { splitLabel } = await import("./render.ts");
  assert.deepEqual(splitLabel("Victoria", 200, false), ["Victoria"]);
  assert.deepEqual(splitLabel("Hackney Wick", 60, false), ["Hackney", "Wick"]);
  assert.deepEqual(splitLabel("Stratford and New Town", 80, false), ["Stratford", "and New Town"]);
  assert.deepEqual(splitLabel("Cwmbrân", 10, false), ["Cwmbrân"]); // nowhere to break
});

test("context areas are thin hairlines in the map's line colour and unlinked; their names show only where they fit on the map, not in the footer", async () => {
  const { renderNeighbourMap } = await import("./render.ts");
  const svg = renderNeighbourMap({
    title: "T",
    subtitle: "S",
    focus: { name: "Focus", outline: poly([0, 0], [1000, 0], [1000, 1000], [0, 1000]) },
    neighbours: [],
    attribution: [],
    context: () => [
      { name: "Near", href: "/ignored", outline: poly([800, 0], [1100, 0], [1100, 1000], [800, 1000]) },
      { name: "Far away", outline: poly([100_000, 0], [101_000, 0], [101_000, 1000], [100_000, 1000]) },
    ],
  });
  assert.doesNotMatch(svg, /stroke-dasharray/);
  assert.match(svg, /<g class="cx" fill="none" stroke-width="1" stroke-opacity="0.45"/);
  assert.match(svg, />Near</);
  assert.doesNotMatch(svg, /Far away/);
  assert.doesNotMatch(svg, /ignored/);
});

test("the SVG uses the map variables, defines them once for both schemes, and the PNG resolves them to light hex", async () => {
  const { renderNeighbourMap } = await import("./render.ts");
  const { toPng } = await import("./png.ts");
  const input = {
    title: "T",
    subtitle: "S",
    focus: { name: "Focus", outline: poly([0, 0], [100, 0], [100, 100], [0, 100]) },
    neighbours: [{ name: "A", outline: poly([100, 0], [200, 0], [200, 100], [100, 100]) }],
    attribution: ["Source"],
    marker: { label: "X", position: [50, 50] },
  } as const;
  const svg = renderNeighbourMap(input);
  assert.match(svg, /<style>svg\{--map-bg:#edfdff;/);
  assert.ok(svg.includes(`@media (prefers-color-scheme: dark){svg{--map-bg:${PALETTE.darkClouds.hex};`));
  assert.ok(svg.includes(`--map-bg:${PALETTE.darkClouds.oklch}`), "dark oklch");
  assert.ok(svg.includes(".bg{fill:var(--map-bg)}"));
  // Every class used in the markup has a rule, and no colour is a literal in the markup.
  for (const name of new Set([...svg.matchAll(/class="([a-z]+)"/g)].map((m) => m[1]!))) assert.ok(svg.includes(`.${name}{`), name);
  assert.doesNotMatch(svg.split("</style>")[1]!, /(?:fill|stroke)="#(?!000")[0-9a-f]+"/);
  // A page defines the variables itself: the embedded map carries none.
  assert.doesNotMatch(renderNeighbourMap({ ...input, embedded: true }), /--map-bg:/);
  assert.ok(toPng(svg).length > 1000);
  assert.ok(toPng(svg, 800, "dark").length > 1000);
});

test("embedded maps leave out the title, subtitle and attribution, and use the room", async () => {
  const { renderNeighbourMap } = await import("./render.ts");
  const input = {
    title: "The Title",
    subtitle: "The Subtitle",
    focus: { name: "Focus", outline: poly([0, 0], [1000, 0], [1000, 1000], [0, 1000]) },
    neighbours: [],
    attribution: ["The Attribution"],
  };
  const full = renderNeighbourMap(input);
  const embedded = renderNeighbourMap({ ...input, embedded: true });
  for (const text of ["The Title", "The Subtitle", "The Attribution"]) {
    assert.ok(full.includes(text), `${text} in the standalone map`);
    assert.ok(!embedded.includes(text), `${text} left out of the embedded map`);
  }
  assert.match(embedded, /500 m/); // the scale bar stays
  const barY = (svg: string) => Number(/<path class="rule" d="M[\d.]+ ([\d.]+)h/.exec(svg)![1]);
  assert.ok(barY(embedded) > barY(full) + 40, `scale bar at ${barY(embedded)} vs ${barY(full)}`);
  assert.ok(barY(embedded) < 800 - 16, "and still inside the canvas");
});
