#!/usr/bin/env node
/**
 * Pre-build every page we know of except individual postcodes, as static assets in `dist/site/`:
 * `<path>/index.html` (the Worker's own renderer) and `<path>/map.svg`, which the page shows as an
 * `<img>`. Offline, deterministic (no timestamps), touches nothing in `data/cache`. Each file is
 * written as soon as it is rendered, so memory holds the data and one page, never the site.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import "temporal-polyfill/global";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "../src/node.ts";
import { toString } from "../src/html.ts";
import { indexPage, placePage } from "../src/pages-places.ts";
import { mapImage } from "../src/pages.ts";
import { indexMap, placeMapFor } from "../src/place-maps.ts";
import { areas, authorities, nations, pathFor, placeAt, regions, type Geography, type Place } from "../src/places.ts";
import { neighbouringWards, postcodeProvenance } from "../src/queries.ts";
import { wardPage } from "../src/pages.ts";
import { details, sections } from "../src/pages-places.ts";
import type { WardCode } from "../src/codes.ts";

export type Written = Readonly<{ kind: string; path: string; bytes: number }>;
export type Sink = (file: string, text: string, kind: string) => void;

/** Every pre-built page, written through `sink` (a path under the site root, its text, and the kind of page). */
export function renderSite(geo: Geography, sink: Sink, wanted: (path: string) => boolean = () => true): void {
  const provenance = postcodeProvenance(geo.wards, geo.postcodes);
  const put = (path: string, kind: string, page: (map: ReturnType<typeof mapImage> | undefined) => string, map: { svg: string; name: string } | undefined) => {
    if (map !== undefined) sink(`${path}/map.svg`, map.svg, `${kind} svg`);
    sink(`${path}/index.html`, page(map === undefined ? undefined : mapImage(`${path}/map.svg`, map.name)), kind);
  };
  const index = (path: string, title: string, list: readonly Place[], kind: "nations" | "areas") =>
    wanted(path) && put(path, "index", (img) => toString(indexPage(title, list, provenance, img)), indexMap(geo, kind));
  index("/administrative", "Nations", nations(geo), "nations");
  index("/postal", "Postcode areas", areas(geo), "areas");

  const place = (target: Place) => wanted(target.path) && put(target.path, target.level, (img) => toString(placePage(geo, target, provenance, img)), placeMapFor(geo, target));
  for (const list of [nations(geo), regions(geo), authorities(geo), areas(geo)]) list.forEach(place);
  for (const shape of geo.postal?.districts ?? []) place(placeAt(geo, "district", shape.code)!);
  for (const shape of geo.postal?.sectors ?? []) place(placeAt(geo, "sector", shape.code)!);

  for (const { code } of geo.wards.wards) {
    if (!wanted(pathFor("ward", code))) continue;
    const result = neighbouringWards(geo.wards, code as WardCode);
    const here = placeAt(geo, "ward", code)!;
    const map = result.svg === undefined ? undefined : { svg: result.svg, name: `Map of ${here.name} ward and its neighbouring wards` };
    put(pathFor("ward", code), "ward", (img) => toString(wardPage({ structured: result.structured }, provenance, { details: details(geo, here, {}), sections: sections(geo, here) }, img)), map);
  }
}

if (import.meta.main) {
  const root = new URL("../dist/site/", import.meta.url).pathname;
  rmSync(root, { recursive: true, force: true });
  const postal = loadPostal();
  const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...(postal === undefined ? {} : { postal }) };
  const counts = new Map<string, number>();
  const start = performance.now();
  renderSite(geo, (file, text, kind) => {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  });
  console.log(`site: ${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")} in ${((performance.now() - start) / 1000).toFixed(1)} s, peak ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`);
}
