/**
 * The map of a place, for its page and its PNG: one design for every level (GitHub issue 37, pull
 * request 38), drawn by `place-map/`. No I/O, so it runs on Workers.
 *
 * Administrative maps name their real areas with collision handling. Postal boundaries
 * are deliberately behind the `postalMap` extension point until OA21 outlines are built.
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

const drawn = (input: AltInput | undefined, options: MapOptions, caption?: string): PlaceMap | undefined =>
  input === undefined || (input.ground.length === 0 && input.points.length === 0)
    ? undefined
    : { svg: renderPlaceMap(input, options), name: input.name, ...(caption === undefined ? {} : { caption }) };

/** The map of a place and what to say under it, or `undefined` when the level has none (a ward and a postcode already have theirs). */
function postalMap(_geo: Geography, _target: Place, _options: MapOptions): PlaceMap | undefined {
  // OA-derived postal outlines will be rendered here. Until then, do not invent a boundary or show interim dots.
  return undefined;
}

export function placeMapFor(geo: Geography, target: Place, { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  if (target.level === "area" || target.level === "district" || target.level === "sector") return postalMap(geo, target, { embedded });
  return drawn(altInputFor(geo, target), { embedded });
}

/** The map for a page: the figure, with its caption when it has one. `undefined` for levels that show no extra map. */
export function placeMap(geo: Geography, target: Place): Html | undefined {
  const map = placeMapFor(geo, target, { embedded: true });
  if (map === undefined) return undefined;
  return html`${figure(map.svg, map.name)}${map.caption === undefined ? "" : html`<p class="caption">${map.caption}</p>`}`;
}

/** The map of an index page: the nations (England and Wales) or the postcode areas, each a link. */
export function indexMap(geo: Geography, kind: "nations" | "areas", { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  return kind === "areas" ? undefined : drawn(indexInputFor(geo, kind), { embedded });
}

/** `indexMap` for a page. */
export function indexMapHtml(geo: Geography, kind: "nations" | "areas"): Html | undefined {
  const map = indexMap(geo, kind, { embedded: true });
  return map === undefined ? undefined : figure(map.svg, map.name);
}
