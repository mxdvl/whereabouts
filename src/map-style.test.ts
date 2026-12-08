import { strict as assert } from "node:assert";
import test from "node:test";
import { MAP_COLOURS, MAP_RULES, mapVariables, resolveVars } from "./map-style.ts";
import { contrast } from "./place-map/kit.ts";
import { PALETTE } from "./theme.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type ShapedGeography } from "./places.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { altInputFor } from "./place-map/index.ts";
import { extentOf, layoutOf, makeView } from "./place-map/kit.ts";
import { wardMapFor } from "./place-maps.ts";
import type { WardCode } from "./codes.ts";

const hex = (name: string, scheme: "light" | "dark") => MAP_COLOURS[name]![scheme].hex;

test("the selected place has the sibling fill (skies) with the accent boundary, in both schemes", () => {
  for (const scheme of ["light", "dark"] as const) {
    assert.equal(hex("selected", scheme), (scheme === "light" ? PALETTE.skies : PALETTE.darkSkies).hex);
    assert.equal(hex("selected", scheme), hex("sibling", scheme));
    assert.equal(hex("on-selected", scheme), hex("ink", scheme));
    assert.equal(hex("selected-line", scheme), PALETTE.glint.hex);
  }
  assert.equal(MAP_COLOURS["selected"]!.light.oklch, PALETTE.skies.oklch);
});

test("parent is the text colour; children are the border colour; siblings a tint", () => {
  assert.equal(hex("parent", "light"), hex("ink", "light"));
  assert.equal(hex("parent", "dark"), hex("ink", "dark"));
  assert.equal(hex("sibling", "light"), PALETTE.skies.hex);
  assert.equal(hex("sibling", "dark"), PALETTE.darkSkies.hex);
  assert.match(MAP_RULES, /\.ch\{stroke:var\(--map-bg\)\}/, "children's edges are the background");
});

test("contrast: text, lines and boundaries are readable against what they sit on", () => {
  for (const scheme of ["light", "dark"] as const) {
    const c = (a: string, b: string) => contrast(hex(a, scheme), hex(b, scheme));
    assert.ok(c("ink", "bg") >= 7, `names on the ground ${scheme}`);
    assert.ok(c("muted", "bg") >= 4.5, `muted on bg ${scheme}`);
    assert.ok(c("on-sibling", "sibling") >= 7, `names on siblings ${scheme}`);
    assert.ok(c("on-selected", "selected") >= 7, `names on the selected fill ${scheme}`);
    assert.ok(c("parent", "bg") >= 7, `parent boundary ${scheme}`);
    assert.ok(c("selected-line", "selected") >= 2, `accent on the fill ${scheme}`);
    assert.ok(c("on-hover", "hover") >= 4.5, `names on the hovered fill ${scheme}`);
    assert.ok(c("selected-line", "bg") >= 2, `accent on the ground ${scheme}`);
    assert.ok(c("line", "bg") >= 3, `hairlines ${scheme}`);
  }
  assert.ok(contrast(hex("selected-line", "dark"), hex("bg", "dark")) >= 3);
});

test("resolveVars: every var() becomes the hex of the scheme, with or without a fallback; deterministic", () => {
  const svg = '<path style="fill:var(--map-selected)" stroke="var(--map-sibling, red)"/><g fill="var(--map-sibling,#123456)"/>';
  assert.equal(resolveVars(svg), '<path style="fill:#c9e9ef" stroke="#c9e9ef"/><g fill="#c9e9ef"/>');
  assert.equal(resolveVars(svg, "dark"), '<path style="fill:#001f25" stroke="#001f25"/><g fill="#001f25"/>');
  assert.equal(resolveVars(svg), resolveVars(svg));
  assert.throws(() => resolveVars("var(--map-nope)"), /unknown map colour/);
  assert.equal(resolveVars("var(--other)"), "var(--other)");
});

test("every var the rules use is defined, in a fixed scheme or in auto", () => {
  const used = new Set([...MAP_RULES.matchAll(/var\(--map-([a-z-]+)\)/g)].map((m) => m[1]!));
  for (const name of used) assert.ok(name in MAP_COLOURS, name);
  assert.match(mapVariables(":root", "dark"), /^:root\{--map-bg:#00333f/);
  assert.match(mapVariables(":root"), /@media \(prefers-color-scheme: dark\)/);
});

const geo: ShapedGeography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("names are plain text in one of three colours, never stroked, in the rules and in every map", () => {
  assert.match(MAP_RULES, /\.t\{fill:var\(--map-ink\)\}/);
  assert.match(MAP_RULES, /\.ts\{fill:var\(--map-on-sibling\)\}/);
  assert.match(MAP_RULES, /\.on\{fill:var\(--map-on-selected\)\}/);
  for (const name of ["t", "ts", "on"]) assert.doesNotMatch(MAP_RULES, new RegExp(`\\.${name}\\{[^}]*stroke`), `.${name} has no stroke`);
  for (const [name, svg] of Object.entries(maps())) {
    assert.doesNotMatch(svg, /<text[^>]*(stroke|paint-order)/, `${name}: no stroke on text`);
    const texts = [...svg.matchAll(/<text class="([a-z]+)"/g)].map((m) => m[1]!);
    for (const cls of texts) assert.ok(["t", "ts", "on", "k", "m"].includes(cls), `${name}: ${cls}`);
  }
});

const maps = () => ({
  authority: placeMapFor(geo, at("authority", "E09000012"), { embedded: true })!.svg,
  region: placeMapFor(geo, at("region", "E12000007"), { embedded: true })!.svg,
  nation: placeMapFor(geo, at("nation", "E92000001"), { embedded: true })!.svg,
  ward: wardMapFor(geo, "E05009374" as WardCode)!.svg,
});

test("every map kind has the same roles: selected, solid parent, children, siblings (skies), everything else plain", () => {
  for (const [name, svg] of Object.entries(maps())) {
    assert.match(svg, /class="sel"/, `${name} selected`);
    assert.match(svg, /class="sb"/, `${name} siblings`);
    assert.ok(!svg.includes("--map-bg:"), `${name} leaves the variables to the page`);
    assert.ok(!svg.includes("stroke-dasharray"), `${name}: nothing is dashed`);
    // One distinction among the places in view: siblings are filled with skies, everything else is the plain ground.
    for (const cls of new Set([...svg.matchAll(/<path d="[^"]*" class="([a-z]+)"/g)].map((m) => m[1]!))) assert.ok(["sb", "ot", "sel", "ch", "par", "sl", "land", "coast"].includes(cls), `${name}: ${cls}`);
  }
  for (const [name, svg] of Object.entries(maps())) if (name !== "nation") assert.match(svg, /class="par"[^>]*stroke-width="1"/, `${name} parent`);
  for (const [name, svg] of Object.entries(maps())) if (name !== "ward") assert.match(svg, /class="ch"/, `${name} children`);
  assert.ok(!maps().nation.includes('class="par"'), "England has no parent on the map");
  assert.match(MAP_RULES, /\.par\{stroke:var\(--map-parent\)\}/);
  assert.match(MAP_RULES, /\.sb\{fill:var\(--map-sibling\);stroke:var\(--map-line\)\}/);
  assert.match(MAP_RULES, /\.ot\{fill:var\(--map-bg\);stroke:var\(--map-line\)\}/, "the same thin edge");
});

test("z-order: others, siblings, selected fill, children, parent, then the selected boundary last", () => {
  const svg = placeMapFor(geo, at("authority", "E09000012"), { embedded: true })!.svg;
  const at_ = (c: string) => svg.indexOf(`class="${c}"`);
  assert.ok(at_("ot") < at_("sb") && at_("sb") < at_("sel") && at_("sel") < at_("ch") && at_("ch") < at_("par") && at_("par") < at_("sl"));
  assert.equal(svg.lastIndexOf('class="sl"') > svg.lastIndexOf('class="ch"'), true);
});

test("the index map has no selected place: the nations are siblings", () => {
  const svg = indexMap(geo, "nations", { embedded: true })!.svg;
  assert.ok(!svg.includes('class="sel"'));
  assert.equal(svg.match(/class="sb"/g)!.length, 2);
});

test("siblings are every place in the same parent, not just the neighbours; places in other parents are not", () => {
  const input = altInputFor(geo, at("region", "E12000007"))!;
  assert.equal(input.siblings!.length, 8, "the eight other regions of England");
  assert.ok(!input.siblings!.some((s) => s.name === "Wales"));
  const authority = altInputFor(geo, at("authority", "E09000003"))!;
  assert.ok(authority.siblings!.some((s) => s.name === "Camden") && !authority.siblings!.some((s) => s.name === "Hertsmere"));
  assert.ok(authority.others(makeView(extentOf(authority), layoutOf(true).frame).visible).some((o) => o.name === "Hertsmere"), "authorities of other regions in view are plain ground");
});

/** Every point of a geometry, as `x,y` text. */
const points = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => new Set((g.type === "Polygon" ? [g.coordinates] : g.coordinates).flatMap((p) => p.flatMap((r) => r.map(([x, y]) => `${x},${y}`))));

test("one resolution: the selected boundary is the outer edge of its children and coincides with its parent's", () => {
  for (const [level, code] of [["authority", "E09000003"], ["region", "E12000007"], ["nation", "E92000001"]] as const) {
    const input = altInputFor(geo, at(level, code))!;
    const children = new Set(input.ground.flatMap((g) => [...points(g.outline)]));
    const selected = points(input.selected!.outline);
    for (const p of selected) assert.ok(children.has(p), `${level}: ${p} is not a point of a child`);
    if (input.parent !== undefined) {
      const parent = points(input.parent.outline);
      assert.ok([...selected].filter((p) => parent.has(p)).length > 0, `${level}: shares an edge with its parent`);
    }
    for (const s of input.siblings ?? []) assert.ok(s.outline.coordinates.length > 0);
  }
});

test("no tooltip: a map has no <title> element (the accessible name is the link's aria-label), and the hover fill is opaque", () => {
  for (const [name, svg] of Object.entries(maps())) {
    assert.doesNotMatch(svg, /<title[ >]/, `${name}: a <title> shows a tooltip on hover`);
    assert.match(svg, /<a [^>]*aria-label="[^"]+"/, `${name}: links are named by aria-label`);
  }
  // The hover rule names its fill and its opacity: a faint sibling or neighbour must not stay faint under the pointer.
  const rule = [...MAP_RULES.matchAll(/(?:^|\})([^{}]*:hover[^{}]*)\{([^}]*)\}/g)].find((m) => /fill:var\(--map-hover\)/.test(m[2]!));
  assert.ok(rule, "a hover rule sets the hover fill");
  assert.match(rule[2]!, /fill-opacity:1(;|$)/, "the hover fill is opaque");
  assert.doesNotMatch(MAP_RULES, /opacity:\s*0?\.\d/, "no rule makes a place translucent");
});
