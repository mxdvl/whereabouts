import { strict as assert } from "node:assert";
import test from "node:test";
import { MAP_COLOURS, MAP_RULES, mapVariables, resolveVars } from "./map-style.ts";
import { contrast } from "./place-map/kit.ts";
import { PALETTE } from "./theme.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type Geography } from "./places.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { neighbouringWards } from "./queries.ts";

const hex = (name: string, scheme: "light" | "dark") => MAP_COLOURS[name]![scheme].hex;

test("the selected place is darkSkies with the accent boundary, in both schemes", () => {
  for (const scheme of ["light", "dark"] as const) {
    assert.equal(hex("selected", scheme), PALETTE.darkSkies.hex);
    assert.equal(hex("selected-line", scheme), PALETTE.glint.hex);
  }
  assert.equal(MAP_COLOURS["selected"]!.light.oklch, "oklch(21% 0.086 207)");
});

test("parent is the text colour; children are the border colour; siblings a tint", () => {
  assert.equal(hex("parent", "light"), hex("ink", "light"));
  assert.equal(hex("parent", "dark"), hex("ink", "dark"));
  assert.equal(hex("sibling", "light"), PALETTE.skies.hex);
  assert.equal(hex("sibling", "dark"), PALETTE.skies.hex);
  assert.equal(hex("sibling", "dark"), "#c9e9ef");
  assert.match(MAP_RULES, /\.ch\{stroke:var\(--map-bg\)\}/, "children's edges are the background");
});

test("contrast: text, lines and boundaries are readable against what they sit on", () => {
  for (const scheme of ["light", "dark"] as const) {
    const c = (a: string, b: string) => contrast(hex(a, scheme), hex(b, scheme));
    assert.ok(c("ink", "bg") >= 7, `ink on bg ${scheme}`);
    assert.ok(c("muted", "bg") >= 4.5, `muted on bg ${scheme}`);
    assert.ok(c("on-sibling", "sibling") >= 7, `names on siblings ${scheme}`);
    assert.ok(c("on-selected", "selected") >= 7, `names on the selected fill ${scheme}`);
    assert.ok(c("parent", "bg") >= 7, `parent boundary ${scheme}`);
    assert.ok(c("selected-line", "selected") >= 3, `accent on the fill ${scheme}`);
    assert.ok(c("selected-line", "bg") >= 2, `accent on the ground ${scheme}`);
    assert.ok(c("line", "bg") >= 3, `hairlines ${scheme}`);
  }
  // The dark fill is close to the dark ground (the brief's colour), so the selected place also differs in boundary weight and a dashed parent, never colour alone.
  assert.ok(contrast(hex("selected-line", "dark"), hex("bg", "dark")) >= 3);
});

test("resolveVars: every var() becomes the hex of the scheme, with or without a fallback; deterministic", () => {
  const svg = '<path style="fill:var(--map-selected)" stroke="var(--map-sibling, red)"/><g fill="var(--map-sibling,#123456)"/>';
  assert.equal(resolveVars(svg), '<path style="fill:#001f25" stroke="#c9e9ef"/><g fill="#c9e9ef"/>');
  assert.equal(resolveVars(svg, "dark"), '<path style="fill:#001f25" stroke="#c9e9ef"/><g fill="#c9e9ef"/>');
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

const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("every map kind has the same roles: selected, parent, children, siblings", () => {
  const authority = placeMapFor(geo, at("authority", "E09000012"), { embedded: true })!.svg;
  const region = placeMapFor(geo, at("region", "E12000007"), { embedded: true })!.svg;
  const nation = placeMapFor(geo, at("nation", "E92000001"), { embedded: true })!.svg;
  const ward = neighbouringWards(geo.wards, "E05009374", undefined, { embedded: true, outlines: geo.outlines! }).svg!;
  for (const [name, svg] of Object.entries({ authority, region, nation, ward })) {
    assert.match(svg, /class="sel"/, `${name} selected`);
    assert.match(svg, /class="sb"/, `${name} siblings`);
    assert.ok(!svg.includes("--map-bg:"), `${name} leaves the variables to the page`);
  }
  for (const [name, svg] of Object.entries({ authority, region, ward })) assert.match(svg, /class="par"[^>]*stroke-dasharray/, `${name} parent`);
  for (const [name, svg] of Object.entries({ authority, region, nation })) assert.match(svg, /class="ch"/, `${name} children`);
  assert.ok(!nation.includes('class="par"'), "England has no parent on the map");
});

test("z-order: selected fill, children, parent, then the selected boundary last", () => {
  const svg = placeMapFor(geo, at("authority", "E09000012"), { embedded: true })!.svg;
  const at_ = (c: string) => svg.indexOf(`class="${c}"`);
  assert.ok(at_("sb") < at_("sel") && at_("sel") < at_("ch") && at_("ch") < at_("par") && at_("par") < at_("sl"));
  assert.equal(svg.lastIndexOf('class="sl"') > svg.lastIndexOf('class="ch"'), true);
});

test("the index map has no selected place: the nations are siblings", () => {
  const svg = indexMap(geo, "nations", { embedded: true })!.svg;
  assert.ok(!svg.includes('class="sel"'));
  assert.equal(svg.match(/class="sb"/g)!.length, 2);
});

test("siblings are every place in the same parent, not just the neighbours", () => {
  const svg = placeMapFor(geo, at("region", "E12000007"), { embedded: true })!.svg;
  assert.equal(svg.match(/class="sb"/g)!.length, 8, "the eight other regions of England");
});
