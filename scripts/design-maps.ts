/**
 * The map style gallery: one map of each kind (nation, region, authority, ward, index of nations), light and dark side by
 * side, as one self-contained HTML file with inline SVG that uses the `--map-*` variables (src/map-style.ts).
 * Written to /tmp/whereabouts-map-styles.html and docs/design/maps/index.html.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { escape } from "../src/html.ts";
import { mapVariables } from "../src/map-style.ts";
import { loadOutlines, loadWards, openPostcodes } from "../src/node.ts";
import { placeAt, type ShapedGeography } from "../src/places.ts";
import { indexMap, placeMapFor } from "../src/place-maps.ts";
import { wardMapFor } from "../src/place-maps.ts";
import type { WardCode } from "../src/codes.ts";

const geo: ShapedGeography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

type Row = Readonly<{ id: string; title: string; selected: string; parent: string; children: string; siblings: string; svg: string }>;
const rows: readonly Row[] = [
  {
    id: "nation",
    title: "Nation: England",
    selected: "England",
    parent: "none (a nation is the top)",
    children: "its regions",
    siblings: "Wales, the other nation",
    svg: placeMapFor(geo, at("nation", "E92000001"), { embedded: true })!.svg,
  },
  {
    id: "region",
    title: "Region: London",
    selected: "London",
    parent: "England",
    children: "its local authorities",
    siblings: "the other eight regions of England",
    svg: placeMapFor(geo, at("region", "E12000007"), { embedded: true })!.svg,
  },
  {
    id: "authority",
    title: "Local authority: Hackney",
    selected: "Hackney",
    parent: "London",
    children: "its wards",
    siblings: "the other London boroughs and the City",
    svg: placeMapFor(geo, at("authority", "E09000012"), { embedded: true })!.svg,
  },
  {
    id: "ward",
    title: "Ward: Hackney Wick",
    selected: "Hackney Wick",
    parent: "Hackney",
    children: "none (a ward has no areas inside)",
    siblings: "every other ward of Hackney; wards of other authorities in view are plain ground",
    svg: wardMapFor(geo, "E05009374" as WardCode)!.svg,
  },
  {
    id: "index",
    title: "Index: the nations",
    selected: "none (the index is not a place)",
    parent: "none",
    children: "none",
    siblings: "England and Wales, each a link, filled with skies",
    svg: indexMap(geo, "nations", { embedded: true })!.svg,
  },
];

const legend = [
  ["Selected", "filled oklch(21% 0.086 207), boundary in the accent orange, thick"],
  ["Parent", "boundary in the text colour, solid"],
  ["Children", "outlined in the border colour, names on the selected fill"],
  ["Siblings", "filled with skies: same parent and level as the selected place, each a link"],
  ["Everything else in view", "the plain background with the same thin edge, each a link"],
  ["Resolution", "every level of a map is drawn from one topology at one tier, so edges coincide"],
  ["Names", "every place in view, centred, moved only to clear another name and only inside its own place; no strokes"],
];

const section = (r: Row) => `<section id="${r.id}"><h2>${escape(r.title)}</h2>
<dl><dt>Selected</dt><dd>${escape(r.selected)}</dd><dt>Parent</dt><dd>${escape(r.parent)}</dd><dt>Children</dt><dd>${escape(r.children)}</dd><dt>Siblings</dt><dd>${escape(r.siblings)}</dd></dl>
<div class="pair"><figure class="light"><figcaption>Light</figcaption>${r.svg}</figure><figure class="dark"><figcaption>Dark</figcaption>${r.svg}</figure></div></section>`;

const page = `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Map styles</title>
<style>${mapVariables(".light", "light")}${mapVariables(".dark", "dark")}
body{margin:0;padding:1rem;font:1rem/1.5 system-ui,sans-serif;background:#fff;color:#111} main{max-width:90rem;margin:0 auto}
section{margin:2rem 0 3rem;border-top:2px solid #ccc;padding-top:.5rem} dl{display:grid;grid-template-columns:max-content 1fr;gap:0 1rem;margin:.5rem 0} dt{font-weight:700} dd{margin:0}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:1rem} figure{margin:0;padding:.5rem;min-width:0} figure.light{background:var(--map-bg);color:var(--map-ink)} figure.dark{background:var(--map-bg);color:var(--map-ink)}
figcaption{font-weight:700} svg{display:block;max-width:100%;height:auto} svg a:hover path,svg a:focus-visible path{fill:var(--map-selected-line);fill-opacity:.35}
@media (max-width:60rem){.pair{grid-template-columns:1fr}}</style></head><body><main>
<h1>Map styles</h1>
<p>One style for every administrative map, from CSS variables defined once from the palette. Left light, right dark.</p>
<ul>${legend.map(([k, v]) => `<li><strong>${k}</strong>: ${escape(v!)}</li>`).join("")}</ul>
${rows.map(section).join("\n")}
</main></body></html>
`;

for (const path of ["/tmp/whereabouts-map-styles.html", "docs/design/maps/index.html"]) {
  mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  writeFileSync(path, page);
}
console.log("file:///tmp/whereabouts-map-styles.html");
