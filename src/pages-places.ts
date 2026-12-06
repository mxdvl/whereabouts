/** HTML for the place pages and the link sections every page shares. Pure: no I/O. */
import { html, type Html } from "./html.ts";
import { layout, type Provenance } from "./pages.ts";
import { placeMap } from "./place-maps.ts";
import { isIdentity, markedKey, markerLabel } from "./place-map/identity.ts";
import { LEVELS, linksFor, type Geography, type Link, type Place, type Plural } from "./places.ts";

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

/** "1 postcode" / "65 postcodes": the unit is stored in the plural. */
export const noun = (n: number, unit: string): string => (n === 1 ? unit.replace(/ies$/, "y").replace(/s$/, "") : unit);

/** A per-item quantity, dash included, in one muted span. No parentheses. `B2 — 65 postcodes` */
const count = (l: Link): Html => (l.count === undefined ? html`` : html` <span class="muted">— ${l.count.toLocaleString("en-GB")} ${noun(l.count, l.unit ?? "")}</span>`);

/**
 * A numbered list: the numbering tells you how many there are, so headings carry no count. When the map
 * marks this list (`marked`), each item starts with the same marker as on the map: its code suffix for areas,
 * districts and sectors (`1` for BN1, `1A` for EC1A), its position otherwise. The marker is decoration for
 * the eye (`aria-hidden`): the link carries the name.
 */
const linkList = (links: readonly Link[], marked = false): Html =>
  marked
    ? html`<ol class="marked">${links.map((l, i) => html`<li><span class="mk" aria-hidden="true">${markerLabel(l, i + 1)}</span> <a href="${l.path}">${l.name}</a>${count(l)}</li>`)}</ol>`
    : html`<ol>${links.map((l) => html`<li><a href="${l.path}">${l.name}</a>${count(l)}</li>`)}</ol>`;

/** Headings for lists of children, named by what the children are. */
const CONTAINS_HEADING: Readonly<Record<Plural, string>> = {
  nations: "Nations",
  regions: "Regions",
  authorities: "Local authorities",
  wards: "Wards",
  areas: "Postcode areas",
  districts: "Postcode districts",
  sectors: "Postcode sectors",
  postcodes: "Postcodes",
};

const NEIGHBOUR_HEADING = { wards: "Neighbouring wards", authorities: "Neighbouring authorities" } as const;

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

/** What the place contains and what is next to it, each under a heading that says what it is. */
export function sections(geo: Geography, target: Place): Html {
  const { links, postcodesTotal } = linksFor(geo, target);
  const key = markedKey(target.level, links.contains);
  // Only codes are shown as markers; wards, authorities, regions and nations are named on their map, so their list is plain.
  const marked = key !== undefined && (links.contains[key] ?? []).some((l) => isIdentity(l.level)) ? key : undefined;
  const contains = (Object.keys(CONTAINS_HEADING) as Plural[]).flatMap((key) => {
    const list = links.contains[key];
    if (list === undefined) return [];
    const capped = key === "postcodes" && postcodesTotal !== undefined && postcodesTotal > list.length;
    return [html`<h2>${CONTAINS_HEADING[key]} in ${target.name}</h2>
${capped ? html`<p>Showing the first ${list.length.toLocaleString("en-GB")} of ${postcodesTotal.toLocaleString("en-GB")} postcodes.</p>` : ""}
${linkList(list, key === marked)}`];
  });
  const neighbours = (["wards", "authorities"] as const).flatMap((key) => {
    const list = links.neighbours[key];
    if (list === undefined) return [];
    return [html`<h2>${NEIGHBOUR_HEADING[key]}</h2>
${list.length === 0 ? html`<p>No ${NEIGHBOUR_HEADING[key].toLowerCase()} in the boundary data (for example an island).</p>` : linkList(list)}`];
  });
  return html`${[...contains, ...neighbours]}`;
}

export function placePage(geo: Geography, target: Place, provenance: Provenance): Html {
  const { links } = linksFor(geo, target);
  const parent = Object.values(links.parents).at(-1);
  return layout(
    `${target.name} · ${LABEL[target.level]} · whereabouts`,
    `${LABEL[target.level]} ${target.name}${parent === undefined ? "" : ` in ${parent.name}`}.`,
    html`<h1>${target.name}</h1>
${placeMap(geo, target)}
${details(geo, target, { first: [{ label: "Code", value: html`${target.code}` }] })}
${sections(geo, target)}`,
    provenance,
  );
}

/** `/areas` and `/nations`: the entry points to each hierarchy. */
export function indexPage(title: string, places: readonly Place[], provenance: Provenance, map?: Html): Html {
  // The index map marks every place: areas by their code, nations by position.
  const marked = map !== undefined && places.some((p) => isIdentity(p.level));
  return layout(
    `${title} · whereabouts`,
    `${title} in England and Wales.`,
    html`<h1>${title}</h1>
${map}
<ol${marked ? html` class="marked"` : ""}>${places.map((p, i) => html`<li>${!marked ? "" : html`<span class="mk" aria-hidden="true">${markerLabel(p, i + 1)}</span> `}<a href="${p.path}">${p.name}</a></li>`)}</ol>`,
    provenance,
  );
}
