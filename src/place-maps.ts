/**
 * The map of a place, for its page and its PNG: one design for every level (GitHub issue 37, pull
 * request 38), drawn by `place-map/`. No I/O, so it runs on Workers.
 *
 * Administrative maps name their real areas with collision handling. Postal maps are drawn from the
 * outlines derived from Output Areas (`postal-map.ts`) when `geo.postal` is loaded.
 */
import { figure } from "./pages.ts";
import { html, type Html } from "./html.ts";
import type { Place, ShapedGeography as Geography } from "./places.ts";
import type { Sprites } from "./place-map/sprites.ts";
import { toBng } from "./bng.ts";
import type { WardCode } from "./codes.ts";
import { postalInputFor } from "./postal-map.ts";
import { postcodeProvenance, toWardOut, wardProvenance } from "./queries.ts";
import { altInputFor, indexInputFor, renderPlaceMap, wardInputFor, type AltInput } from "./place-map/index.ts";

export type PlaceMap = Readonly<{
  svg: string;
  /** The accessible name of the map. */
  name: string;
  /** One sentence under the map when it shows postcodes instead of a boundary. */
  caption?: string;
}>;

export type MapOptions = Readonly<{ embedded?: boolean; sprites?: Sprites }>;

const drawn = (input: AltInput | undefined, options: MapOptions, caption?: string): PlaceMap | undefined =>
  input === undefined || (input.ground.length === 0 && input.selected === undefined)
    ? undefined
    : { svg: renderPlaceMap(input, options), name: input.name, ...(caption === undefined ? {} : { caption }) };

/** The map of a postal place from its derived outline, or `undefined` when the shapes are not loaded or the place has none. Dots on the sector view only. */
function postalMap(geo: Geography, target: Place, options: MapOptions): PlaceMap | undefined {
  if (geo.postal === undefined) return undefined;
  const { attribution } = postcodeProvenance(geo.wards, geo.postcodes);
  const postcodes = target.level === "sector"
    ? geo.postcodes.inArea(/^[A-Z]+/.exec(target.code)![0]).filter((r) => r.postcode.slice(0, -2) === target.code).map((r) => toBng(r.latitude, r.longitude))
    : [];
  return drawn(postalInputFor(geo.postal, target, { attribution, vintage: "2021", postcodes }), options);
}

export function placeMapFor(geo: Geography, target: Place, { embedded = false, sprites }: MapOptions = {}): PlaceMap | undefined {
  const options = { embedded, ...(sprites === undefined ? {} : { sprites }) };
  if (target.level === "area" || target.level === "district" || target.level === "sector") return postalMap(geo, target, options);
  return drawn(altInputFor(geo, target), options);
}

/** The map for a page: the figure, with its caption when it has one. `undefined` for levels that show no extra map. */
export function placeMap(geo: Geography, target: Place, sprites?: Sprites): Html | undefined {
  const map = placeMapFor(geo, target, { embedded: true, ...(sprites === undefined ? {} : { sprites }) });
  if (map === undefined) return undefined;
  return html`${figure(map.svg, map.name)}${map.caption === undefined ? "" : html`<p class="caption">${map.caption}</p>`}`;
}

/** The map of the nations index: England and Wales, each a link. The postcode areas index has no map: areas have no boundary yet. */
export function indexMap(geo: Geography, kind: "nations" | "areas", { embedded = false, sprites }: MapOptions = {}): PlaceMap | undefined {
  return kind === "areas" ? undefined : drawn(indexInputFor(geo), { embedded, ...(sprites === undefined ? {} : { sprites }) });
}

/** `indexMap` for a page. */
export function indexMapHtml(geo: Geography, kind: "nations" | "areas", sprites?: Sprites): Html | undefined {
  const map = indexMap(geo, kind, { embedded: true, ...(sprites === undefined ? {} : { sprites }) });
  return map === undefined ? undefined : figure(map.svg, map.name);
}

/** The map of a ward and its neighbours, for its page. `undefined` for a ward the data does not know. */
export function wardMapFor(geo: Geography, code: WardCode, { embedded = true, sprites }: MapOptions = {}): PlaceMap | undefined {
  const ward = geo.wards.get(code);
  if (ward === undefined) return undefined;
  const { vintage, attribution } = wardProvenance(geo.wards);
  const focus = toWardOut(ward);
  const count = ward.neighbours.length;
  const input = wardInputFor({ wards: geo.wards, outlines: geo.outlines }, ward, {
    title: `${focus.name}, ${focus.authority}`,
    context: `${count} neighbouring ${count === 1 ? "ward" : "wards"}`,
    vintage: `Boundaries ${vintage}`,
    attribution,
  });
  return { svg: renderPlaceMap(input, { embedded, ...(sprites === undefined ? {} : { sprites }) }), name: `Map of ${ward.name} ward and its ${count} neighbouring wards` };
}
