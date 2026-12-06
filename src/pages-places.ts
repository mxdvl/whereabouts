/** HTML for the place pages and the link sections every page shares. Pure: no I/O. */
import { html, type Html } from "./html.ts";
import { layout, type Provenance } from "./pages.ts";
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

const count = (l: Link): string => (l.count === undefined ? "" : ` (${l.count.toLocaleString("en-GB")} ${l.unit ?? ""})`.replace(" )", ")"));

const linkList = (links: readonly Link[]): Html => html`<ul>${links.map((l) => html`<li><a href="${l.path}">${l.name}</a>${count(l)}</li>`)}</ul>`;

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
  const contains = (Object.keys(CONTAINS_HEADING) as Plural[]).flatMap((key) => {
    const list = links.contains[key];
    if (list === undefined) return [];
    const capped = key === "postcodes" && postcodesTotal !== undefined && postcodesTotal > list.length;
    return [html`<h2>${CONTAINS_HEADING[key]} in ${target.name} (${list.length.toLocaleString("en-GB")})</h2>
${capped ? html`<p>Showing the first ${list.length.toLocaleString("en-GB")} of ${postcodesTotal.toLocaleString("en-GB")} postcodes.</p>` : ""}
${linkList(list)}`];
  });
  const neighbours = (["wards", "authorities"] as const).flatMap((key) => {
    const list = links.neighbours[key];
    if (list === undefined) return [];
    return [html`<h2>${NEIGHBOUR_HEADING[key]} (${list.length})</h2>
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
${details(geo, target, { first: [{ label: "Code", value: html`${target.code}` }] })}
${sections(geo, target)}`,
    provenance,
  );
}

/** `/areas` and `/nations`: the entry points to each hierarchy. */
export function indexPage(title: string, places: readonly Place[], provenance: Provenance): Html {
  return layout(
    `${title} · whereabouts`,
    `${title} in England and Wales.`,
    html`<h1>${title}</h1>
<ul>${places.map((p) => html`<li><a href="${p.path}">${p.name}</a></li>`)}</ul>`,
    provenance,
  );
}
