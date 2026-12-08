#!/usr/bin/env node
/**
 * Pre-build every page we know of except individual postcodes, as static assets in `dist/site/`: the shared sprites
 * (`pipeline/sprites.ts`, `maps/`) and `<path>/index.html`, whose map is an inline `<svg>` of one `<use>` per place
 * with its names laid out here (the Worker has 10 ms of CPU: it renders no page and no map). Offline, deterministic
 * (no timestamps), touches nothing in `data/cache`. Each file is written as soon as it is rendered, so memory
 * holds the data and one page, never the site.
 */
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import "temporal-polyfill/global";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "../src/node.ts";
import { toString } from "../src/html.ts";
import { details, indexPage, placePage, sections } from "../src/pages-places.ts";
import { wardPage } from "../src/pages.ts";
import { figure } from "../src/pages.ts";
import { indexMapHtml, placeMap, wardMapFor } from "../src/place-maps.ts";
import { areas, nations, pathFor, placeAt, regions, authorities, type Place, type ShapedGeography as Geography } from "../src/places.ts";
import { neighbouringWards, postcodeProvenance } from "../src/queries.ts";
import type { WardCode } from "../src/codes.ts";
import type { Sprites } from "../src/place-map/sprites.ts";
import { SECURITY } from "../src/http.ts";
import { buildSprites } from "./sprites.ts";

/** Workers Static Assets `_headers`: the page headers of the Worker's own pages, for every asset. */
export const HEADERS = `/*\n${Object.entries(SECURITY).map(([name, value]) => `  ${name}: ${value}`).join("\n")}\n`;

export type Written = Readonly<{ kind: string; path: string; bytes: number }>;
export type Sink = (file: string, text: string, kind: string) => void;

/** What to leave out: sector pages when the site would not fit the 20,000 files of the free plan. */
export type SiteOptions = Readonly<{ sectors?: boolean; wanted?: (path: string) => boolean }>;

/** Every pre-built page, written through `sink` (a path under the site root, its text, and the kind of page). */
export function renderPages(geo: Geography, sprites: Sprites, sink: Sink, { sectors = true, wanted = () => true }: SiteOptions = {}): void {
  const provenance = postcodeProvenance(geo.wards, geo.postcodes);
  const put = (path: string, kind: string, page: string) => sink(`${path}/index.html`, page, kind);
  const index = (path: string, title: string, list: readonly Place[], kind: "nations" | "areas") =>
    wanted(path) && put(path, "index", toString(indexPage(title, list, provenance, indexMapHtml(geo, kind, sprites))));
  index("/administrative", "Nations", nations(geo), "nations");
  index("/postal", "Postcode areas", areas(geo), "areas");

  const place = (target: Place) => wanted(target.path) && put(target.path, target.level, toString(placePage(geo, target, provenance, placeMap(geo, target, sprites))));
  for (const list of [nations(geo), regions(geo), authorities(geo), areas(geo)]) list.forEach(place);
  for (const shape of geo.postal?.districts ?? []) place(placeAt(geo, "district", shape.code)!);
  if (sectors) for (const shape of geo.postal?.sectors ?? []) place(placeAt(geo, "sector", shape.code)!);

  for (const { code } of geo.wards.wards) {
    const path = pathFor("ward", code);
    if (!wanted(path)) continue;
    const result = neighbouringWards(geo.wards, code as WardCode);
    const here = placeAt(geo, "ward", code)!;
    const map = wardMapFor(geo, code as WardCode, { sprites });
    put(path, "ward", toString(wardPage(result, provenance, { details: details(geo, here, {}), sections: sections(geo, here) }, map === undefined ? undefined : figure(map.svg, map.name))));
  }
}

/** The sprites, then the pages. */
export function renderSite(geo: Geography, sink: Sink, options: SiteOptions = {}): void {
  const { files, sprites } = buildSprites(geo);
  for (const [name, text] of files) sink(name, text, "sprite");
  renderPages(geo, sprites, sink, options);
  // Last: `mise run site` skips the build when this exists, so a build that stopped half way is run again.
  sink("_headers", HEADERS, "headers");
}

if (import.meta.main) {
  /** `SITE_ONLY=/administrative/E05009374,/postal/e15` builds just those pages (and every sprite) into `dist/site-partial/`, to look at them. */
  const only = process.env["SITE_ONLY"]?.split(",");
  const final = new URL("../dist/site/", import.meta.url).pathname;
  // Built beside the last site and swapped in at the end: a build that is stopped half way leaves the last one in place.
  const root = new URL(only === undefined ? "../dist/site-building/" : "../dist/site-partial/", import.meta.url).pathname;
  rmSync(root, { recursive: true, force: true });
  const postal = loadPostal();
  const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...(postal === undefined ? {} : { postal }) };
  const counts = new Map<string, number>();
  const bytes = new Map<string, number>();
  const start = performance.now();
  const sectors = process.env["SITE_SECTORS"] !== "0";
  const wanted = (path: string) => only === undefined || only.includes(path);
  renderSite(geo, (file, text, kind) => {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    bytes.set(kind, (bytes.get(kind) ?? 0) + Buffer.byteLength(text));
  }, { sectors, wanted });
  if (only === undefined) {
    rmSync(final, { recursive: true, force: true });
    renameSync(root, final);
  }
  console.log(`site: ${[...counts].map(([k, n]) => `${n} ${k}`).join(", ")} in ${((performance.now() - start) / 1000).toFixed(1)} s, peak ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB`);
}
