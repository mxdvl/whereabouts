/**
 * The map of a place, for its page and its PNG: one design for every level (GitHub issue 37, pull
 * request 38), drawn by `place-map/`. No I/O, so it runs on Workers.
 *
 *   nation     its regions (England) or authorities (Wales), marked 1, 2, 3 as in the page's list
 *   region     its authorities, marked by position
 *   authority  its wards, marked by position
 *   area       its districts, marked by the part of the code after the area (BN1 is 1, EC1A is 1A)
 *   district   its sectors, marked by their last digit
 *   sector     its postcodes as tiny dots over the wards, a marker per ward
 *
 * Postcode areas, districts and sectors have no official boundary: no map draws one. The caption
 * under such a map says so.
 */
import { figure } from "./pages.ts";
import { html, type Html } from "./html.ts";
import type { Geography, Place } from "./places.ts";
import { altInputFor, indexInputFor, renderPlaceMap, type AltInput } from "./place-map/index.ts";

export type PlaceMap = Readonly<{
  svg: string;
  /** The accessible name of the map. */
  name: string;
  /** One sentence under the map when it shows postcodes instead of a boundary. */
  caption?: string;
}>;

export type MapOptions = Readonly<{ embedded?: boolean }>;

const CAPTIONS: Readonly<Record<string, string>> = {
  area: "A postcode area has no official boundary, so none is drawn: each dot is a postcode, and each marker is a district, at the middle of its postcodes.",
  district: "A postcode district has no official boundary, so none is drawn: each dot is a postcode, and each marker is a sector, at the middle of its postcodes.",
  sector: "A postcode sector has no official boundary, so none is drawn: each dot is a postcode, and each marker is a ward, at the middle of this sector's postcodes in it.",
};

const drawn = (input: AltInput | undefined, options: MapOptions, caption?: string): PlaceMap | undefined =>
  input === undefined || (input.ground.length === 0 && input.points.length === 0)
    ? undefined
    : { svg: renderPlaceMap(input, options), name: input.name, ...(caption === undefined ? {} : { caption }) };

/** The map of a place and what to say under it, or `undefined` when the level has none (a ward and a postcode already have theirs). */
export function placeMapFor(geo: Geography, target: Place, { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  return drawn(altInputFor(geo, target), { embedded }, CAPTIONS[target.level]);
}

/** The map for a page: the figure, with its caption when it has one. `undefined` for levels that show no extra map. */
export function placeMap(geo: Geography, target: Place): Html | undefined {
  const map = placeMapFor(geo, target, { embedded: true });
  if (map === undefined) return undefined;
  return html`${figure(map.svg, map.name)}${map.caption === undefined ? "" : html`<p class="caption">${map.caption}</p>`}`;
}

/** The map of an index page: the nations (England and Wales) or the postcode areas, each a link. */
export function indexMap(geo: Geography, kind: "nations" | "areas", { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  return drawn(indexInputFor(geo, kind), { embedded });
}

/** `indexMap` for a page. */
export function indexMapHtml(geo: Geography, kind: "nations" | "areas"): Html | undefined {
  const map = indexMap(geo, kind, { embedded: true });
  return map === undefined ? undefined : figure(map.svg, map.name);
}
