/** HTML for the place pages and the link sections every page shares. Pure: no I/O. */
import { html, type Html } from "./html.ts";
import { layout, type Provenance } from "./pages.ts";
import { placeMap } from "./place-maps.ts";
import { renderLadder } from "./ladder/index.ts";
import { LEVELS, linksFor, type Geography, type Place } from "./places.ts";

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

export const levelLabel = (level: Place["level"]): string => LABEL[level];

/** Singularise a displayed unit; retained for shared UI-rule checks. */
export const noun = (n: number, unit: string): string => (n === 1 ? unit.replace(/ies$/, "y").replace(/s$/, "") : unit);


/** A row of the details table: a label and a value. */
export type Row = Readonly<{ label: string; value: Html }>;
/** An external service, shown together in the "Elsewhere" row. More services append here. */
export type Elsewhere = Readonly<{ name: string; url: string }>;
/** What a page adds to the shared details table: its own rows, and the external services for it. */
export type Extras = Readonly<{ first?: readonly Row[]; rows?: readonly Row[]; elsewhere?: readonly Elsewhere[] }>;

/** How many postcodes a place holds, when its links add them up. */
function postcodeTotal({ links, postcodesTotal }: ReturnType<typeof linksFor>): number | undefined {
  if (postcodesTotal !== undefined) return postcodesTotal;
  const list = [links.contains.sectors, links.contains.districts, links.contains.wards, links.contains.areas].find((l) => l !== undefined && l[0]?.unit === "postcodes");
  return list?.reduce((n, l) => n + (l.count ?? 0), 0);
}

/**
 * The one details table of a page: every parent by level, each a link to that place's page, then
 * facts (a postcode count), the page's own rows, and "Elsewhere" for external services.
 * This is the only place parents appear.
 */
export function details(geo: Geography, target: Place, { first = [], rows = [], elsewhere = [] }: Extras = {}): Html {
  const set = linksFor(geo, target);
  const total = postcodeTotal(set);
  const all: Row[] = [
    ...first,
    ...LEVELS.flatMap((level) => (set.links.parents[level] === undefined ? [] : [{ label: LABEL[level], value: html`<a href="${set.links.parents[level].path}">${set.links.parents[level].name}</a>` }])),
    ...(total === undefined ? [] : [{ label: "Postcodes", value: html`${total.toLocaleString("en-GB")}` }]),
    ...rows,
    ...(elsewhere.length === 0 ? [] : [{ label: "Elsewhere", value: html`${elsewhere.map((e, i) => html`${i === 0 ? "" : " · "}<a href="${e.url}">${e.name}</a>`)}` }]),
  ];
  return all.length === 0 ? html`` : html`<dl>${all.map((r) => html`<dt>${r.label}</dt><dd>${r.value}</dd>`)}</dl>`;
}

/** The one hierarchy presentation for every place page. */
export function sections(geo: Geography, target: Place): Html {
  const neighbours = linksFor(geo, target).links.neighbours;
  const neighbourLinks = [...(neighbours.wards ?? []), ...(neighbours.authorities ?? [])];
  return html`${renderLadder(geo, target)}${neighbourLinks.length === 0 ? "" : html`<h2>Neighbouring areas</h2><ol>${neighbourLinks.map((place) => html`<li><a href="${place.path}">${place.name}</a></li>`)}</ol>`}`;
}

/** `map` replaces the inline map (the pre-built site shows an `<img>` of the map's own SVG file). */
export function placePage(geo: Geography, target: Place, provenance: Provenance, map: Html | undefined = placeMap(geo, target)): Html {
  const { links } = linksFor(geo, target);
  const parent = Object.values(links.parents).at(-1);
  return layout(
    `${target.name} · ${LABEL[target.level]} · whereabouts`,
    `${LABEL[target.level]} ${target.name}${parent === undefined ? "" : ` in ${parent.name}`}.`,
    html`<h1>${target.name}</h1>
${map}
${details(geo, target, { first: [{ label: "Code", value: html`${target.code}` }] })}
${sections(geo, target)}`,
    provenance,
  );
}

/** `/areas` and `/nations`: the entry points to each hierarchy. */
export function indexPage(title: string, places: readonly Place[], provenance: Provenance, map?: Html): Html {
  return layout(
    `${title} · whereabouts`,
    `${title} in England and Wales.`,
    html`<h1>${title}</h1>
${map}
<ol>${places.map((p) => html`<li><a href="${p.path}">${p.name}</a></li>`)}</ol>`,
    provenance,
  );
}
