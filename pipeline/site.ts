#!/usr/bin/env node
/**
 * Pre-build every page we know of except individual postcodes, as static assets in `dist/site/`: the shared sprites
 * (`pipeline/sprites.ts`, `maps/`) and `<path>/index.html`, whose map is an inline `<svg>` of one `<use>` per place
 * with its names laid out here (the Worker has 10 ms of CPU: it renders no page and no map). Offline, deterministic
 * (no timestamps), touches nothing in `data/cache`. Each file is written as soon as it is rendered, so memory
 * holds the data and one page, never the site.
 */
import { renameSync, rmSync } from "node:fs";
import "temporal-polyfill/global";
import { toString } from "../src/html.ts";
import { details, indexPage, placePage, sections } from "../src/pages-places.ts";
import { wardPage } from "../src/pages.ts";
import { figure } from "../src/pages.ts";
import { indexMapHtml, placeMap, wardMapFor } from "../src/place-maps.ts";
import { areas, nations, pathFor, placeAt, regions, authorities, type Place, type ShapedGeography as Geography } from "../src/places.ts";
import { neighbouringWards, postcodeProvenance } from "../src/queries.ts";
import type { WardCode } from "../src/codes.ts";
import type { Sprites } from "../src/place-map/sprites.ts";
import { LIMITS, SITE_LIMITS, siteLimitProblems } from "../src/limits.ts";
import { buildSprites } from "./sprites.ts";
import { buildSite, defaultWorkers, HEADERS } from "./site-build.ts";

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
  const workers = Number(process.env["SITE_WORKERS"] ?? defaultWorkers());
  const start = performance.now();
  const { files, perWorker } = await buildSite({ root, workers, sectors: process.env["SITE_SECTORS"] !== "0", ...(only === undefined ? {} : { only }) });
  if (only === undefined) {
    rmSync(final, { recursive: true, force: true });
    renameSync(root, final);
  }
  const kinds = new Map<string, number>();
  for (const file of files) kinds.set(file.kind, (kinds.get(file.kind) ?? 0) + 1);
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const seconds = (performance.now() - start) / 1000;
  console.log(`site: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ")}; ${files.length} files, ${(total / 2 ** 20).toFixed(1)} MB, ${workers} workers, ${seconds.toFixed(1)} s`);
  console.log(`memory: peak RSS of the process ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} MB; heap per worker ${perWorker.map((w) => w.heapMB.toFixed(0)).join(", ")} MB; busy ${perWorker.map((w) => w.seconds.toFixed(0)).join(", ")} s`);
  // The platform's limits: over the hard ones the deploy would fail after the upload, so fail here. Headroom is a warning.
  const sizes = files.map((file) => ({ path: file.path, bytes: file.bytes }));
  for (const problem of siteLimitProblems(sizes, SITE_LIMITS.headroom)) console.warn(`site: near the limit: ${problem}`);
  const over = siteLimitProblems(sizes, SITE_LIMITS.hard);
  if (over.length > 0) {
    console.error(`site: over the Workers Static Assets limits (${LIMITS.assetFiles} files, ${LIMITS.assetFileBytes / 2 ** 20} MiB a file):\n  ${over.join("\n  ")}`);
    process.exitCode = 1;
  }
}
