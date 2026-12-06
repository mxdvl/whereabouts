/** HTML for the place pages and the link sections every page shares. Pure: no I/O. */
import { html, type Html } from "./html.ts";
import { layout, type Provenance } from "./pages.ts";
import { ancestors, linksFor, MAX_POSTCODES, type Geography, type Link, type Place } from "./places.ts";

const LABEL = {
  nation: "Nation",
  region: "Region",
  authority: "Local authority",
  ward: "Ward",
  area: "Postcode area",
  district: "Postcode district",
  sector: "Postcode sector",
  postcode: "Postcode",
} as const;

const PLURAL = {
  nation: "nations",
  region: "regions",
  authority: "local authorities",
  ward: "wards",
  area: "postcode areas",
  district: "postcode districts",
  sector: "postcode sectors",
  postcode: "postcodes",
} as const;

export const levelLabel = (level: Place["level"]): string => LABEL[level];

/** The root of each hierarchy has an index page, so a breadcrumb never dead-ends before `/`. */
const INDEX: Readonly<Partial<Record<Place["level"], Place>>> = {
  area: { level: "area", code: "", name: "Postcode areas", path: "/areas" },
};

/** Home, then the ancestors, then the page itself (not a link). */
export function breadcrumb(geo: Geography, target: Place | { name: string; root?: Place }): Html {
  const trail: { name: string; path?: string }[] = [{ name: "Home", path: "/" }];
  if ("level" in target) {
    const index = INDEX[(ancestors(geo, target)[0] ?? target).level];
    if (index !== undefined) trail.push({ name: index.name, path: index.path });
    trail.push(...ancestors(geo, target), { name: target.name });
  } else {
    trail.push({ name: target.name });
  }
  return html`<nav aria-label="Breadcrumb"><ol>${trail.map((t, i) => (t.path === undefined ? html`<li aria-current="page">${t.name}</li>` : html`<li><a href="${t.path}">${t.name}</a>${i < trail.length - 1 ? " ›" : ""}</li>`))}</ol></nav>`;
}

const count = (l: Link): string => (l.count === undefined ? "" : ` (${l.count.toLocaleString("en-GB")} ${l.unit ?? ""})`.replace(" )", ")"));

const linkList = (links: readonly Link[]): Html => html`<ul>${links.map((l) => html`<li><a href="${l.path}">${l.name}</a>${count(l)}</li>`)}</ul>`;

/** Links grouped by level with a heading each, so "Also" reads as "Districts", "Sectors"... */
function grouped(links: readonly Link[]): Html {
  const levels = [...new Set(links.map((l) => l.level))];
  return html`${levels.map((level) => html`<h3>${PLURAL[level][0]!.toUpperCase()}${PLURAL[level].slice(1)}</h3>${linkList(links.filter((l) => l.level === level))}`)}`;
}

/** Contains, Next to and Also, from the place's links. `skip` leaves out a section a page already shows. */
export function sections(geo: Geography, target: Place, skip: readonly ("down" | "across")[] = []): Html {
  const { links, downTotal } = linksFor(geo, target);
  const capped = downTotal > links.down.length;
  const noun = links.down[0] === undefined ? "" : PLURAL[links.down[0].level];
  return html`${links.down.length === 0 || skip.includes("down") ? "" : html`<h2>Contains (${downTotal.toLocaleString("en-GB")} ${noun})</h2>
${capped ? html`<p>Showing the first ${MAX_POSTCODES} of ${downTotal.toLocaleString("en-GB")} ${noun}. Use the narrower pages listed under Also to see the rest.</p>` : ""}
${linkList(links.down)}`}
${links.across.length === 0 || skip.includes("across") ? "" : html`<h2>Next to</h2>${linkList(links.across)}`}
${links.also.length === 0 ? "" : html`<h2>Also</h2>${grouped(links.also)}`}`;
}

export function placePage(geo: Geography, target: Place, provenance: Provenance): Html {
  const { links } = linksFor(geo, target);
  const parent = links.up[0];
  return layout(
    `${target.name} · ${LABEL[target.level]} · whereabouts`,
    `${LABEL[target.level]} ${target.name}${parent === undefined ? "" : ` in ${parent.name}`}.`,
    html`${breadcrumb(geo, target)}
<h1>${target.name}</h1>
<dl>
<dt>${LABEL[target.level]}</dt><dd>${target.code}</dd>
${parent === undefined ? "" : html`<dt>In</dt><dd><a href="${parent.path}">${parent.name}</a></dd>`}
</dl>
${sections(geo, target)}`,
    provenance,
  );
}

/** `/areas` and `/nations`: the entry points to each hierarchy. */
export function indexPage(geo: Geography, title: string, places: readonly Place[], provenance: Provenance): Html {
  return layout(
    `${title} · whereabouts`,
    `${title} in England and Wales.`,
    html`${breadcrumb(geo, { name: title })}
<h1>${title}</h1>
<ul>${places.map((p) => html`<li><a href="${p.path}">${p.name}</a></li>`)}</ul>`,
    provenance,
  );
}
