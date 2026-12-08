/** HTML pages: pure functions from structured query results to markup. No I/O. */
import { EXAMPLES, jsonExample } from "./examples.ts";
import { PALETTE } from "./theme.ts";
import { MAP_RULES, mapVariables } from "./map-style.ts";
import { SPRITE_RULES } from "./place-map/sprites.ts";
import { LADDER_CSS } from "./ladder/l3-details.ts";
import { html, raw, type Html } from "./html.ts";
import type { NeighbourResult, PostcodeAnswer } from "./queries.ts";
import type { SearchResult } from "./search.ts";

export const REPO = "https://github.com/mxdvl/whereabouts";

export type Provenance = Readonly<{ vintage: Readonly<{ wards: string; postcodes: string }>; attribution: readonly string[] }>;

// All colours and the font stack live here (palette from src/theme.ts, shared with the PNG maps).
const STYLE = `
@font-face { font-family: "IBM Plex Sans"; font-weight: 400; font-display: swap; src: local("IBM Plex Sans"), url("/fonts/IBMPlexSans-Regular.ttf") format("truetype"); }
@font-face { font-family: "IBM Plex Sans"; font-weight: 700; font-display: swap; src: local("IBM Plex Sans Bold"), url("/fonts/IBMPlexSans-Bold.ttf") format("truetype"); }
:root {
  color-scheme: light dark;
  --font: "IBM Plex Sans", system-ui, sans-serif;
  --background: ${PALETTE.clouds.hex};
  --surface: ${PALETTE.skies.hex};
  --text: ${PALETTE.earth.hex};
  --muted: ${PALETTE.muted.hex};
  --link: ${PALETTE.ocean.hex};
  --accent: ${PALETTE.glint.hex};
  --border: ${PALETTE.skies.hex};
  --focus: ${PALETTE.glint.hex};
}
@supports (color: oklch(0% 0 0)) {
  :root {
    --background: ${PALETTE.clouds.oklch};
    --surface: ${PALETTE.skies.oklch};
    --text: ${PALETTE.earth.oklch};
    --muted: ${PALETTE.muted.oklch};
    --link: oklch(48% 0.1 201);
    --accent: ${PALETTE.glint.oklch};
    --border: ${PALETTE.skies.oklch};
    --focus: ${PALETTE.glint.oklch};
  }
}
@media (prefers-color-scheme: dark) {
  :root { --background: ${PALETTE.darkClouds.hex}; --surface: ${PALETTE.darkSkies.hex}; --text: ${PALETTE.clouds.hex}; --muted: ${PALETTE.mutedDark.hex}; --link: ${PALETTE.ocean.hex}; --border: ${PALETTE.darkSkies.hex}; }
  @supports (color: oklch(0% 0 0)) {
    :root { --background: ${PALETTE.darkClouds.oklch}; --surface: ${PALETTE.darkSkies.oklch}; --text: ${PALETTE.clouds.oklch}; --muted: ${PALETTE.mutedDark.oklch}; --link: ${PALETTE.ocean.oklch}; --border: ${PALETTE.darkSkies.oklch}; }
  }
}
${mapVariables(":root")}
${MAP_RULES}${SPRITE_RULES}
* { box-sizing: border-box; }
body { margin: 0; font: 1rem/1.5 var(--font); color: var(--text); background: var(--background); }
header, main, footer { max-width: 52rem; margin: 0 auto; padding: 1rem; }
header { border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: center; justify-content: space-between; }
.brand { display: flex; flex-direction: column; line-height: 1.2; }
.brand a { color: var(--text); text-decoration: none; }
.brand a:first-child { font-size: 1.25rem; font-weight: 700; }
.brand a.byline { font-size: .875rem; color: var(--muted); }
.brand a:hover, .brand a:focus-visible { text-decoration: underline; }
h1 { line-height: 1.2; margin: .5rem 0 1rem; }
a { color: var(--link); }
a:focus-visible, pre:focus-visible, input:focus-visible, button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
svg, img.map { display: block; max-width: 100%; height: auto; margin: 1rem 0; border: 1px solid var(--border); }
.caption { color: var(--muted); font-size: .875rem; margin: -.5rem 0 1rem; }
svg a { cursor: pointer; }
svg a:focus-visible { outline: 3px solid var(--focus); }
form { display: flex; flex-wrap: wrap; gap: .5rem; align-items: stretch; }
label { display: block; font-weight: 600; flex: 1 0 100%; }
header form { flex: 1 1 18rem; max-width: 28rem; }
.skip { position: absolute; left: .5rem; top: -4rem; padding: .5rem 1rem; background: var(--background); border: 2px solid var(--focus); }
.skip:focus { top: .5rem; }
input[type=search] { flex: 1 1 14rem; font: inherit; color: var(--text); background: var(--surface); padding: .5rem; border: 1px solid var(--muted); border-radius: .25rem; appearance: none; }
input[type=search]::placeholder { color: var(--muted); opacity: 1; }
input[type=search]:hover, input[type=search]:focus { border-color: var(--accent); }
button { font: inherit; font-weight: 700; padding: .5rem 1rem; border: 1px solid var(--muted); border-radius: .25rem; background: var(--surface); color: var(--text); cursor: pointer; }
button:hover { border-color: var(--accent); }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1rem; }
dt { color: var(--muted); }
dd { margin: 0; }
pre { overflow-x: auto; padding: 1rem; background: var(--surface); border: 1px solid var(--border); }
h2 { margin-top: 1.5rem; }
.muted { color: var(--muted); }
${LADDER_CSS}
h3 { margin: 1rem 0 .25rem; font-size: 1rem; color: var(--muted); }
footer { color: var(--muted); font-size: .875rem; border-top: 1px solid var(--border); }
footer p { margin: .25rem 0; }
`;

export function layout(title: string, description: string, body: Html, provenance: Provenance): Html {
  return html`<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<style>${raw(STYLE)}</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header>
<div class="brand">
<a href="/">Whereabouts</a>
<a class="byline" href="https://www.mxdvl.com">by @mxdvl</a>
</div>
<form action="/search" method="get" role="search" aria-label="Search">
<label for="q">Search places</label>
<input id="q" name="q" type="search" required autocomplete="off" placeholder="E15 2GW, BN, Hackney or Cardiff">
<button type="submit">Search</button>
</form>
</header>
<main id="main">
${body}
</main>
<footer>
${provenance.attribution.map((line) => html`<p>${line}</p>`)}
<p>Ward boundaries ${provenance.vintage.wards}; postcode lookup ${provenance.vintage.postcodes}.</p>
<p><a href="${REPO}">Source on GitHub</a> · <a href="/">Connect an MCP client</a></p>
</footer>
</body>
</html>
`;
}

/** The map, reused unchanged except for the accessible name; responsive via the CSS above. */
export function figure(svg: string, name: string): Html {
  if (!svg.startsWith("<svg ")) throw new Error("the map SVG must start with <svg ");
  // A replacer function: the name comes from data and must not be read as a `$` pattern.
  return raw(svg.replace("<svg ", () => html`<svg role="img" aria-label="${name}" `.text));
}

/** A map as an image of its own SVG file, which carries its light and dark rules. */
export const mapImage = (src: string, name: string): Html => html`<img class="map" src="${src}" alt="${name}" width="800" height="800">`;

export function landingPage(origin: string, provenance: Provenance): Html {
  const config = JSON.stringify({ mcpServers: { whereabouts: { url: `${origin}/mcp` } } }, null, 2);
  return layout(
    "whereabouts: UK geography for people and MCP clients",
    "Electoral wards, neighbouring wards and postcodes for England and Wales, with maps.",
    html`<h1>Whereabouts</h1>
<p>Consistent, structured answers and maps about UK geography (England and Wales so far): which ward a postcode is in, and which wards border which. The same data is available to people here and to AI assistants over MCP.</p>
<h2>Browse</h2>
<p>Start from the <a href="/administrative">nations</a> (England, Wales) or the <a href="/postal">postcode areas</a>. Every page names the places it sits in, the places it holds and its neighbours, each a link.</p>
<h2>Search</h2>
<p>Search for a postcode, a postcode area like BN, a ward or a local authority. Every place that matches is listed, whatever its level, except places inside another match; a query with one match left goes straight to it.</p>
<h2>Try it</h2>
<ol>${EXAMPLES.map((e) => html`<li><a href="${e.path}">${e.label}</a>: ${e.note}</li>`)}</ol>
<p>Every page also answers scripts. Ask for JSON with an <code>Accept</code> header:</p>
<pre tabindex="0"><code>${jsonExample(origin)}</code></pre>
<h2>Connect an MCP client</h2>
<p>Streamable HTTP endpoint: <code>${origin}/mcp</code>. Tools: <code>find_postcode</code>, <code>postcode_area</code>, <code>find_place</code>, <code>find_ward</code>, <code>neighbouring_wards</code>.</p>
<pre tabindex="0"><code>${config}</code></pre>
`,
    provenance,
  );
}

export function notFoundPage(message: string, provenance: Provenance, heading = "Not found"): Html {
  return layout(`${heading} · whereabouts`, message, html`<h1>${heading}</h1><p>${message}</p><p><a href="/">Back to the start</a></p>`, provenance);
}

/** The details table and link sections, built by the caller from the place model. */
export type Navigation = Readonly<{ details: Html; sections: Html }>;

export function postcodePage(answer: PostcodeAnswer, provenance: Provenance, nav?: Navigation): Html {
  const r = answer.structured;
  if (r.status !== "found") throw new Error("postcodePage needs a found postcode");
  const { postcode, ward } = r;
  return layout(
    `${postcode} · whereabouts`,
    ward ? `${postcode} is in ${ward.name} ward, ${ward.authority}.` : `Where ${postcode} is.`,
    html`<h1>${postcode}</h1>
${answer.svg === undefined ? "" : figure(answer.svg, `Map of ${ward?.name ?? postcode} ward and its neighbouring wards, with ${postcode} marked`)}
${nav?.details}
${nav?.sections}`,
    provenance,
  );
}

/** `map` replaces the inline map (the pre-built site shows an `<img>` of the map's own SVG file). */
export function wardPage(result: NeighbourResult, provenance: Provenance, nav?: Navigation, map?: Html): Html {
  const r = result.structured;
  if (r.status !== "found") throw new Error("wardPage needs a found ward");
  const { ward, neighbours = [] } = r;
  return layout(
    `${ward.name}, ${ward.authority} · whereabouts`,
    `${ward.name} ward in ${ward.authority} and its ${neighbours.length} neighbouring wards.`,
    html`<h1>${ward.name}</h1>
${map ?? (result.svg === undefined ? "" : figure(result.svg, `Map of ${ward.name} ward and its ${neighbours.length} neighbouring wards`))}
${nav?.details}
${nav?.sections}`,
    provenance,
  );
}

/** Results grouped by level, each group a numbered list; the headings carry no count (the numbering is the count). */
export function searchPage(result: SearchResult, provenance: Provenance): Html {
  const { query, groups, total } = result;
  const n = (x: number) => x.toLocaleString("en-GB");
  const list = (g: SearchResult["groups"][number]) => {
    const noun = g.label.toLowerCase();
    return html`<h2>${g.label}</h2>
${g.total > g.shown ? html`<p>Showing the first ${n(g.shown)} of ${n(g.total)} ${noun}.${g.showAllPath === undefined ? "" : html` <a href="${g.showAllPath}">Show all ${n(g.total)} ${noun}</a>`}</p>` : ""}
<ol>${g.items.map((i) => html`<li><a href="${i.path}">${i.name}</a>${i.context === undefined ? "" : html` <span class="muted">— ${i.context}</span>`}</li>`)}</ol>`;
  };
  const body =
    total === 0
      ? html`<h1>No match for “${query}”</h1>
<p>Check the spelling. Try a postcode, a postcode area like BN, a ward or a local authority in England or Wales.</p>`
      : html`<h1>Results for “${query}”</h1>
${groups.map(list)}`;
  return layout(`Search: ${query} · whereabouts`, `Search results for ${query}.`, body, provenance);
}
