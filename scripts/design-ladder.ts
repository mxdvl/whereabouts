/**
 * The ladder gallery: options L1 to L3 (how the ladder is presented) and M1, M2 (administrative maps) on
 * three real pages, light and dark, as one self-contained HTML file with inline SVG. Not committed:
 * written to /tmp/whereabouts-design/ladder/index.html (GitHub issue 37; docs/design/ladder/README.md).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { escape, html, raw, toString, type Html } from "../src/html.ts";
import { LADDERS, ladderOf } from "../src/ladder/index.ts";
import { loadOutlines, loadWards, openPostcodes } from "../src/node.ts";
import { STYLE } from "../src/pages.ts";
import { altInputFor, renderPlaceMapWithKey } from "../src/place-map/index.ts";
import { wardMapFor } from "../src/place-maps.ts";
import type { WardCode } from "../src/codes.ts";
import { placeAt, type ShapedGeography, type Level } from "../src/places.ts";
import { PALETTE } from "../src/theme.ts";

const geo: ShapedGeography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const OUT = "/tmp/whereabouts-design/ladder/index.html";

const abbey = geo.wards.wards.find((w) => w.name === "Abbey" && w.ladName === "Buckinghamshire")!;
const PAGES: readonly (readonly [string, Level, string])[] = [
  ["ward", "ward", abbey.code],
  ["district", "district", "HP11"],
  ["authority", "authority", "E06000043"],
];

const themes = {
  light: `--background:${PALETTE.clouds.hex};--surface:${PALETTE.skies.hex};--text:${PALETTE.earth.hex};--muted:${PALETTE.muted.hex};--link:#007a82;--accent:${PALETTE.glint.hex};--border:${PALETTE.skies.hex};--focus:${PALETTE.glint.hex}`,
  dark: `--background:${PALETTE.darkClouds.hex};--surface:${PALETTE.darkSkies.hex};--text:${PALETTE.clouds.hex};--muted:${PALETTE.mutedDark.hex};--link:${PALETTE.ocean.hex};--accent:${PALETTE.glint.hex};--border:#0a4a58;--focus:${PALETTE.glint.hex}`,
} as const;

const pair = (render: (scheme: "light" | "dark") => Html): Html =>
  html`<div class="pair">${(["light", "dark"] as const).map((s) => html`<div class="box ${s}" style="${themes[s]}">${render(s)}</div>`)}</div>`;

const option = (id: string, title: string, caption: string, body: Html): Html =>
  html`<section class="opt" id="${id}-${current}"><h4><span class="id">${id}</span> ${title}</h4><p class="cap">${caption}</p>${body}</section>`;
let current = "";

const CAPTIONS: Readonly<Record<string, string>> = {
  L1: "Nested lists. The chain of parents indents down to the subject, who is marked 'This ward' (the name is the heading, not repeated); children sit beneath. The other slice is a titled tree below.",
  L2: "Two columns, Administrative and Postal, one rung per level. Own slice: parents, highlighted subject, children indented. Other slice: the same rungs with what relates. Cross-slice tree below.",
  L3: "Collapsible tree, no script. The chain is open; children open when twelve or fewer; the related tree opens to the deepest level that keeps 24 rows showing.",
  M1: "Names only, every one that fits, biggest first, nudged with a leader when moved; names with no clear room are left off and listed on the page.",
  M2: "Names inside the areas big enough to hold them, small numbered dots for the rest, with the key list beside the map.",
  P0: "Today: identity markers on the postal map (the design the human dislikes). Shown for comparison.",
  P1: "Interim only, until sector outlines exist: the same dots with plain code text at each place and no marker.",
  W: "The ward's own map (neighbouring wards), unchanged: wards already carry their names.",
};

const sections: Html[] = [];
for (const [kind, level, code] of PAGES) {
  const place = placeAt(geo, level, code)!;
  current = kind;
  const ladder = ladderOf(geo, place);
  const head = html`<h3>${place.name} <span class="muted">— ${kind === "ward" ? "ward, in Buckinghamshire" : kind === "district" ? "postcode district" : "local authority"}</span></h3>`;
  const ladders = LADDERS.map((l) =>
    option(
      l.id,
      l.name,
      CAPTIONS[l.id]!,
      pair(() => html`<style>${raw(l.css)}</style><h1>${place.name}</h1>${l.render(ladder)}`),
    ),
  );
  const maps: Html[] = [];
  const input = altInputFor(geo, place);
  if (kind === "authority" && input !== undefined) {
    for (const [id, title, names] of [
      ["M1", "Names with collision handling", "all"],
      ["M2", "Names on the larger areas, a short list for the rest", "inside"],
    ] as const) {
      maps.push(
        option(
          id,
          title,
          CAPTIONS[id]!,
          pair((s) => {
            const { svg, rest } = renderPlaceMapWithKey(input, { scheme: s, embedded: true, names });
            return html`<div class="map">${raw(svg)}${rest.length === 0 ? "" : html`<ol class="key">${rest.map((r) => html`<li><a href="${r.href}">${r.name}</a></li>`)}</ol>`}</div>`;
          }),
        ),
      );
    }
  } else if (kind === "district" && input !== undefined) {
    maps.push(
      option(
        "P0",
        "Markers (today)",
        CAPTIONS.P0!,
        pair((s) => html`<div class="map">${raw(renderPlaceMapWithKey(input, { scheme: s, embedded: true }).svg)}</div>`),
      ),
    );
    maps.push(
      option(
        "P1",
        "Plain codes",
        CAPTIONS.P1!,
        pair((s) => html`<div class="map">${raw(renderPlaceMapWithKey(input, { scheme: s, embedded: true, codes: "text" }).svg)}</div>`),
      ),
    );
  } else if (kind === "ward") {
    const svg = wardMapFor(geo, abbey.code as WardCode)?.svg;
    if (svg !== undefined) maps.push(option("W", "Ward map", CAPTIONS.W!, html`<div class="map">${raw(svg)}</div>`));
  }
  sections.push(html`<section class="page" id="${kind}">${head}<h4 class="group">Ladder</h4>${ladders}<h4 class="group">Map</h4>${maps}</section>`);
}

const page = html`<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ladder options</title>
<style>${raw(STYLE.replace(/@font-face[^\n]*\n/g, ""))}
body{padding:1rem} .gal{max-width:90rem;margin:0 auto} .pair{display:grid;grid-template-columns:1fr 1fr;gap:1rem} .box{padding:1rem;border:1px solid var(--border);background:var(--background);color:var(--text);min-width:0}
.box h1{font-size:1.5rem;margin:0 0 .5rem} .id{display:inline-block;background:var(--text);color:var(--background);padding:0 .5rem;border-radius:.75rem;font-size:.9rem} .cap{max-width:60rem;color:var(--muted)}
.page{margin-bottom:4rem} .group{margin:1.5rem 0 .5rem;border-top:2px solid var(--border);padding-top:.5rem} .map{display:flex;gap:1rem;align-items:flex-start} .map svg{flex:1 1 20rem;margin:0} .key{font-size:.8125rem;margin:0;padding-left:1.5rem;columns:2}
@media (max-width:60rem){.pair{grid-template-columns:1fr}}</style></head><body><div class="gal"><h1>Ladder options</h1>
<p>Reply with, for example, <strong>L2 with M1</strong>. Left: light. Right: dark. Pages: the ward Abbey, the postcode district HP11 and the authority Brighton and Hove. ${raw(escape(""))}</p>
${sections}</div></body></html>`;

mkdirSync("/tmp/whereabouts-design/ladder", { recursive: true });
writeFileSync(OUT, toString(page));
console.log(`file://${OUT}`);
