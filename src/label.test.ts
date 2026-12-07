import assert from "node:assert/strict";
import { test } from "node:test";
import { bestPlace, labelSpot } from "./render.ts";
import { renderPlaceMap, type AltInput } from "./place-map/index.ts";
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

const rect = (x0: number, y0: number, x1: number, y1: number) => poly([x0, y0], [x1, y0], [x1, y1], [x0, y1]);
const input = (over: Partial<AltInput> = {}): AltInput => ({
  level: "ward", title: "The Title", context: "The Context", vintage: "The Vintage", attribution: ["The Attribution"], itemUnit: "wards", items: [], unit: undefined, ground: [],
  selected: { name: "Focus", outline: rect(0, 0, 1000, 1000) }, others: () => [], name: "Map", description: "A map", ...over,
});

test("places are links around their shape; the PNG still renders", async () => {
  const { toPng } = await import("./png.ts");
  const svg = renderPlaceMap(input({ siblings: [{ name: "A & B", href: "/administrative/E05000001", outline: rect(1000, 0, 2000, 1000) }] }));
  assert.match(svg, /<a id="p\d+" href="\/administrative\/E05000001" aria-label="A &amp; B"><path /);
  assert.equal(svg.match(/<a /g)?.length, 1);
  assert.ok(toPng(svg).length > 1000);
});

test("other places in view are plain ground with the siblings' edge, links, and named where they fit", () => {
  const svg = renderPlaceMap(input({ others: () => [
    { name: "Near", href: "/near", outline: rect(1000, 0, 1600, 1000) },
    { name: "Far away", href: "/far", outline: rect(100_000, 0, 101_000, 1000) },
  ] }));
  assert.match(svg, /<a id="p\d+" href="\/near" aria-label="Near"><path d="[^"]*" class="ot"/);
  assert.match(svg, />Near</);
  assert.match(svg, /class="t"[^>]*>(<tspan[^>]*>)?Near/);
});

test("the SVG uses the map variables, defines them once for both schemes, and the PNG resolves them to light hex", async () => {
  const { toPng } = await import("./png.ts");
  const full = input({ siblings: [{ name: "A", href: "/a", outline: rect(1000, 0, 2000, 1000) }], marker: { label: "X", position: [500, 500] } });
  const svg = renderPlaceMap(full);
  assert.match(svg, /<style>svg\{--map-bg:#edfdff;/);
  assert.ok(svg.includes(`@media (prefers-color-scheme: dark){svg{--map-bg:${PALETTE.darkClouds.hex};`));
  assert.ok(svg.includes(`--map-bg:${PALETTE.darkClouds.oklch}`), "dark oklch");
  assert.ok(svg.includes(".bg{fill:var(--map-bg)}"));
  // Every class used in the markup has a rule, and no colour is a literal in the markup.
  for (const name of new Set([...svg.matchAll(/class="([a-z]+)"/g)].map((m) => m[1]!))) assert.ok(svg.includes(`.${name}{`), name);
  assert.doesNotMatch(svg.split("</style>")[1]!, /(?:fill|stroke)="#(?!000")[0-9a-f]+"/);
  // A page defines the variables itself: the embedded map carries none.
  assert.doesNotMatch(renderPlaceMap(full, { embedded: true }), /--map-bg:/);
  assert.ok(toPng(svg).length > 1000);
  assert.ok(toPng(svg, 800, "dark").length > 1000);
});

test("embedded maps leave out the title, context and attribution, and use the room", () => {
  const full = renderPlaceMap(input());
  const embedded = renderPlaceMap(input(), { embedded: true });
  for (const text of ["The Title", "The Context", "The Vintage", "The Attribution"]) {
    assert.ok(full.includes(text), `${text} in the standalone map`);
    assert.ok(!embedded.includes(text), `${text} left out of the embedded map`);
  }
  assert.match(embedded, /\d+ m</); // the scale bar stays
  const barY = (svg: string) => Number(/<path class="rule" d="M[\d.]+ ([\d.]+)h/.exec(svg)![1]);
  assert.ok(barY(embedded) > barY(full) + 30, `scale bar at ${barY(embedded)} vs ${barY(full)}`);
  assert.ok(barY(embedded) < 800 - 16, "and still inside the canvas");
});

test("full bleed: geometry is cut at the canvas edge, not at an inner frame", () => {
  const svg = renderPlaceMap(input({ siblings: [{ name: "Wide", href: "/w", outline: rect(-50_000, 0, 0, 1000) }] }), { embedded: true });
  assert.match(svg, /<clipPath id="mc"><rect x="0" y="0" width="800" /, "the whole width is drawn, bleeding off both edges");
  const sibling = /class="sb"/.exec(svg) === null ? "" : svg.split('class="sb"')[0]!.split("d=\"").at(-1)!;
  const xs = [...sibling.matchAll(/M?L?(-?[\d.]+) /g)].map((m) => Number(m[1]));
  assert.ok(xs.some((x) => x < 24), `the sibling fill reaches past the 24 px margin: ${Math.min(...xs)}`);
});

test("no plates: text sits straight on the map, and the map runs under the title and the scale bar", () => {
  const svg = renderPlaceMap(input({ siblings: [{ name: "Wide", href: "/w", outline: rect(-50_000, 0, 0, 1000) }] }));
  assert.equal(svg.match(/<rect /g)?.length, 2, "the background and the clip, no boxes behind text");
  assert.match(svg, /<clipPath id="mc"><rect x="0" y="0" width="800" height="800"/, "geometry bleeds to every edge of the canvas");
  assert.doesNotMatch(svg, /<text[^>]*(stroke|paint-order)/);
});
