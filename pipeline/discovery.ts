/**
 * What the site build adds beside the pages, for crawlers and agents: `robots.txt` (a source file), the sitemaps,
 * `llms.txt` and the `/data` page. Offline, deterministic, no geometry: it reads `data/postcodes/`, the ward header
 * and the file sizes only. The 20,000 files of the free plan are counted by `checkFileLimit`.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { toString } from "../src/html.ts";
import { CORE_FILES, llmsTxt, sitemaps, type DataFile } from "../src/dataset.ts";
import { dataPage } from "../src/pages.ts";
import type { Provenance } from "../src/pages.ts";

/** Workers Static Assets on the free plan. */
export const SITE_FILE_LIMIT = 20_000;

export type Extra = Readonly<{ file: string; text: string; kind: string }>;

/** `/administrative/E05009374/index.html` -> `/administrative/E05009374`; the home page is `/`. */
export const pagePath = (file: string): string => (file === "index.html" ? "/" : `/${file.replace(/\/?index\.html$/, "")}`);

/** Every pre-built page worth listing: the files of kind page (not sprites, not the extras). */
export const sitemapPaths = (files: readonly string[]): readonly string[] => ["/", "/data", ...files.filter((f) => f.endsWith("/index.html")).map(pagePath)].filter((p, i, all) => all.indexOf(p) === i).toSorted();

/** Throw when the site has more files than the plan allows. */
export function checkFileLimit(count: number, limit: number = SITE_FILE_LIMIT): void {
  if (count > limit) throw new Error(`the site has ${count} files, the plan allows ${limit}: build without sector pages (SITE_SECTORS=0) or ask for a bigger plan`);
}

const dataDir = new URL("../data/", import.meta.url);

type Head = Readonly<{ vintage: string; attribution: readonly string[] }>;

/** The postcode shards and every other packaged file of the dataset, with sizes, in a fixed order. */
export function dataFiles(dir: URL = dataDir): readonly (DataFile & Readonly<{ bytes: number }>)[] {
  const sized = (path: string, title: string, format: string) => ({ path, title, format, bytes: statSync(new URL(path.slice("data/".length), dir)).size });
  const shards = readdirSync(new URL("postcodes/", dir)).filter((n) => n.endsWith(".csv.br")).toSorted();
  const postal = readdirSync(new URL("postal/", dir)).filter((n) => /\.(arcs\.bin|head\.txt)$/.test(n)).toSorted();
  return [
    ...CORE_FILES.map((f) => sized(f.path, f.title, f.format)),
    ...postal.map((n) => sized(`data/postal/${n}`, "Derived postal outlines: areas, districts, sectors", "application/octet-stream")),
    ...shards.map((n) => sized(`data/postcodes/${n}`, `Postcodes of area ${n.slice(0, -".csv.br".length)}`, "application/x-brotli")),
  ];
}

/** The attribution and vintages the pages print, from the two small headers (no geometry is parsed). */
export function provenance(dir: URL = dataDir): Provenance {
  const wards = JSON.parse(readFileSync(new URL("england-wales.head.txt", dir), "utf8")) as Head;
  const postcodes = JSON.parse(readFileSync(new URL("postcodes/manifest.json", dir), "utf8")) as Head;
  return { vintage: { wards: wards.vintage, postcodes: postcodes.vintage }, attribution: [...new Set([...wards.attribution, ...postcodes.attribution])] };
}

/** robots.txt, llms.txt, /data and the sitemaps for the pages in `files` (paths under the site root). */
export function extras(files: readonly string[], dir: URL = dataDir): readonly Extra[] {
  const info = provenance(dir);
  const listed = dataFiles(dir);
  const sitemap = sitemaps(sitemapPaths(files));
  return [
    { file: "robots.txt", text: readFileSync(new URL("./static/robots.txt", import.meta.url), "utf8"), kind: "robots" },
    { file: "llms.txt", text: llmsTxt({ attribution: info.attribution, vintages: info.vintage, shards: listed.filter((f) => f.path.startsWith("data/postcodes/") && f.path.endsWith(".csv.br")).length }), kind: "llms" },
    { file: "data/index.html", text: toString(dataPage(listed, info)), kind: "data" },
    ...[...sitemap].map(([file, text]) => ({ file, text, kind: "sitemap" })),
  ];
}
