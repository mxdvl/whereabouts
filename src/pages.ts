/** HTML pages: pure functions from structured query results to markup. No I/O. */
import { EXAMPLES, jsonExample } from "./examples.ts";
import { html, raw, type Html } from "./html.ts";
import type { NeighbourResult, PostcodeAnswer, WardOut, WardResult } from "./queries.ts";

export const REPO = "https://github.com/mxdvl/whereabouts";

export type Provenance = Readonly<{ vintage: Readonly<{ wards: string; postcodes: string }>; attribution: readonly string[] }>;

// All colours and the font stack live here, so the design-consistency issue (#18) restyles one place.
const STYLE = `
:root {
  --font: system-ui, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif;
  --background: #fbfaf7;
  --text: #1d2733;
  --muted: #5b6672;
  --link: #0b5cad;
  --accent: #e4572e;
  --border: #d9d6cf;
  --focus: #e4572e;
}
* { box-sizing: border-box; }
body { margin: 0; font: 1rem/1.5 var(--font); color: var(--text); background: var(--background); }
header, main, footer { max-width: 52rem; margin: 0 auto; padding: 1rem; }
header { border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: .5rem 1.5rem; align-items: center; justify-content: space-between; }
header a.brand { font-weight: 700; color: var(--text); text-decoration: none; }
h1 { line-height: 1.2; margin: .5rem 0 1rem; }
a { color: var(--link); }
a:focus-visible, pre:focus-visible, input:focus-visible, button:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
svg { display: block; max-width: 100%; height: auto; margin: 1rem 0; border: 1px solid var(--border); }
form { display: flex; flex-wrap: wrap; gap: .5rem; align-items: end; }
label { display: block; font-weight: 600; flex: 1 0 100%; }
header form { flex: 1 1 18rem; max-width: 28rem; }
.skip { position: absolute; left: .5rem; top: -4rem; padding: .5rem 1rem; background: var(--background); border: 2px solid var(--focus); }
.skip:focus { top: .5rem; }
input[type=search] { flex: 1 1 14rem; font: inherit; padding: .5rem; border: 1px solid var(--muted); border-radius: .25rem; }
button { font: inherit; padding: .5rem 1rem; border: 0; border-radius: .25rem; background: var(--text); color: var(--background); cursor: pointer; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: .25rem 1rem; }
dt { color: var(--muted); }
dd { margin: 0; }
pre { overflow-x: auto; padding: 1rem; background: #fff; border: 1px solid var(--border); }
footer { color: var(--muted); font-size: .875rem; border-top: 1px solid var(--border); }
footer p { margin: .25rem 0; }
`;

function layout(title: string, description: string, body: Html, provenance: Provenance): Html {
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
<a class="brand" href="/">whereabouts</a>
<form action="/search" method="get" role="search" aria-label="Search">
<label for="q">Postcode or ward name</label>
<input id="q" name="q" type="search" required autocomplete="off" placeholder="E15 2GW or Hackney Wick">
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

const wardLink = (ward: Pick<WardOut, "code" | "name">): Html => html`<a href="/wards/${ward.code}">${ward.name}</a>`;

const wardList = (wards: readonly WardOut[]): Html =>
  html`<ul>${wards.map((w) => html`<li>${wardLink(w)}, ${w.authority}</li>`)}</ul>`;

export function landingPage(origin: string, provenance: Provenance): Html {
  const config = JSON.stringify({ mcpServers: { whereabouts: { url: `${origin}/mcp` } } }, null, 2);
  return layout(
    "whereabouts: UK geography for people and MCP clients",
    "Electoral wards, neighbouring wards and postcodes for England and Wales, with maps.",
    html`<h1>whereabouts</h1>
<p>Consistent, structured answers and maps about UK geography (England and Wales so far): which ward a postcode is in, and which wards border which. The same data is available to people here and to AI assistants over MCP.</p>
<h2>Try it</h2>
<ul>${EXAMPLES.map((e) => html`<li><a href="${e.path}">${e.label}</a>: ${e.note}</li>`)}</ul>
<p>Every page also answers scripts. Ask for JSON with an <code>Accept</code> header:</p>
<pre tabindex="0"><code>${jsonExample(origin)}</code></pre>
<h2>Connect an MCP client</h2>
<p>Streamable HTTP endpoint: <code>${origin}/mcp</code>. Tools: <code>find_postcode</code>, <code>find_ward</code>, <code>neighbouring_wards</code>.</p>
<pre tabindex="0"><code>${config}</code></pre>
`,
    provenance,
  );
}

export function notFoundPage(message: string, provenance: Provenance, heading = "Not found"): Html {
  return layout(`${heading} · whereabouts`, message, html`<h1>${heading}</h1><p>${message}</p><p><a href="/">Back to the start</a></p>`, provenance);
}

export function postcodePage(answer: PostcodeAnswer, provenance: Provenance): Html {
  const r = answer.structured;
  if (r.status !== "found") throw new Error("postcodePage needs a found postcode");
  const { postcode, ward, wardCode, location, links } = r;
  return layout(
    `${postcode} · whereabouts`,
    ward ? `${postcode} is in ${ward.name} ward, ${ward.authority}.` : `Where ${postcode} is.`,
    html`<h1>${postcode}</h1>
${answer.svg === undefined ? "" : figure(answer.svg, `Map of ${ward?.name ?? postcode} ward and its neighbouring wards, with ${postcode} marked`)}
${ward ? html`<p>The neighbouring wards are listed on the <a href="/wards/${ward.code}">${ward.name} ward page</a>.</p>` : ""}
<dl>
<dt>Ward</dt><dd>${ward ? wardLink(ward) : `${wardCode} (no boundary in our data)`}</dd>
<dt>Authority</dt><dd>${ward?.authority ?? "unknown"}</dd>
<dt>Sector</dt><dd>${r.sector}</dd>
<dt>District</dt><dd>${r.district}</dd>
<dt>Area</dt><dd>${r.area}</dd>
<dt>Location</dt><dd>${location.latitude}, ${location.longitude}</dd>
<dt>Links</dt><dd><a href="${links.findThatPostcode}">findthatpostcode</a> · <a href="${links.openStreetMap}">OpenStreetMap</a></dd>
</dl>`,
    provenance,
  );
}

export function wardPage(result: NeighbourResult, provenance: Provenance): Html {
  const r = result.structured;
  if (r.status !== "found") throw new Error("wardPage needs a found ward");
  const { ward, neighbours = [] } = r;
  return layout(
    `${ward.name}, ${ward.authority} · whereabouts`,
    `${ward.name} ward in ${ward.authority} and its ${neighbours.length} neighbouring wards.`,
    html`<h1>${ward.name}</h1>
${result.svg === undefined ? "" : figure(result.svg, `Map of ${ward.name} ward and its ${neighbours.length} neighbouring wards`)}
<dl>
<dt>Code</dt><dd>${ward.code}</dd>
${ward.nameCy === undefined ? "" : html`<dt>Welsh name</dt><dd>${ward.nameCy}</dd>`}
<dt>Authority</dt><dd>${ward.authority} (${ward.authorityCode})</dd>
</dl>
<h2>Neighbouring wards (${neighbours.length})</h2>
${neighbours.length === 0 ? html`<p>No neighbouring wards in the boundary data (for example an island).</p>` : wardList(neighbours)}`,
    provenance,
  );
}

export function searchPage(query: string, result: WardResult, provenance: Provenance): Html {
  const body =
    result.status === "ambiguous"
      ? html`<h1>${result.totalCandidates} wards match “${query}”</h1>
${result.totalCandidates > result.candidates.length ? html`<p>Showing ${result.candidates.length} of ${result.totalCandidates}. Try a longer name.</p>` : ""}
${wardList(result.candidates)}`
      : html`<h1>No match for “${query}”</h1>
<p>Check the spelling, or try a shorter part of the name. Only wards and postcodes in England and Wales are covered.</p>`;
  return layout(`Search: ${query} · whereabouts`, `Search results for ${query}.`, body, provenance);
}
