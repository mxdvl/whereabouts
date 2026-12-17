/**
 * Where the whole dataset lives and how crawlers and agents are told: pure functions, no I/O, no node:* imports
 * (the landing page, in the Worker, uses them too). Every absolute URL starts from `BASE_URL` (src/places.ts).
 */
import packageJson from "../package.json" with { type: "json" };
import { BASE_URL } from "./places.ts";

export const PACKAGE = "@mxdvl/whereabouts";
export const VERSION: string = packageJson.version;
export const GITHUB = "https://github.com/mxdvl/whereabouts";
export const NPM_PAGE = `https://www.npmjs.com/package/${PACKAGE}`;
export const OGL = "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/";
/** Not pinned to a version: the latest published one. */
export const JSDELIVR = `https://cdn.jsdelivr.net/npm/${PACKAGE}`;
export const npmTarball = (version: string): string => `https://registry.npmjs.org/${PACKAGE}/-/whereabouts-${version}.tgz`;
export const jsdelivrUrl = (path: string): string => `${JSDELIVR}/${path}`;

export type DataFile = Readonly<{ path: string; title: string; format: string }>;

/** The files that are the dataset, as paths inside the npm package (the postcode shards are listed by the build, from `data/postcodes/`). */
export const CORE_FILES: readonly DataFile[] = [
  { path: "data/england-wales.head.txt", title: "Ward topology: index and names (packed, with data/england-wales.arcs.bin)", format: "text/plain" },
  { path: "data/england-wales.arcs.bin", title: "Ward topology: arcs (packed)", format: "application/octet-stream" },
  { path: "data/postcodes/manifest.json", title: "Postcode lookup: vintage, attribution, wards, regions and nations", format: "application/json" },
  { path: "data/indicators/census-2021.json", title: "Census 2021 counts per ward, authority, nation", format: "application/json" },
  { path: "data/datasets.json", title: "The dataset registry: sources, methods, vintages", format: "application/json" },
];

export const POSTCODE_SHARD = "data/postcodes/<AREA>.csv.br";

export type Vintages = Readonly<{ wards: string; postcodes: string; census?: string }>;

/** Census 2021 day. */
const CENSUS = "2021-03-21";

/** An ISO 8601 interval from the earliest to the latest vintage (`2021-03-21/2026-12`). */
export function temporalCoverage(vintages: Vintages): string {
  const all = [vintages.census ?? CENSUS, vintages.wards, vintages.postcodes].toSorted();
  return `${all[0]}/${all.at(-1)}`;
}

/** schema.org `Dataset`, for the home page and `/data`. */
export function datasetJsonLd({ vintages, attribution, files = CORE_FILES, version = VERSION }: Readonly<{ vintages: Vintages; attribution: readonly string[]; files?: readonly DataFile[]; version?: string }>): Readonly<Record<string, unknown>> {
  return {
    "@context": "https://schema.org",
    "@type": "Dataset",
    "@id": `${BASE_URL}/data`,
    name: "Whereabouts: UK geography for England and Wales",
    description: "Electoral wards and their neighbours, postcodes with their ward, local authority, region and nation, postal areas, districts and sectors, and Census 2021 counts per ward, as one consistent dataset.",
    url: `${BASE_URL}/data`,
    license: OGL,
    isAccessibleForFree: true,
    creator: { "@type": "Person", name: "mxdvl", url: "https://www.mxdvl.com" },
    isBasedOn: "https://www.ons.gov.uk/methodology/geography/ukgeographies",
    citation: attribution,
    version,
    spatialCoverage: { "@type": "Place", name: "England and Wales" },
    temporalCoverage: temporalCoverage(vintages),
    distribution: [
      { "@type": "DataDownload", name: `${PACKAGE} ${version} (npm tarball, data included)`, encodingFormat: "application/gzip", contentUrl: npmTarball(version) },
      { "@type": "DataDownload", name: "mxdvl/whereabouts on GitHub", encodingFormat: "text/html", contentUrl: `${GITHUB}/tree/main/data` },
      ...files.map((file) => ({ "@type": "DataDownload", name: file.title, encodingFormat: file.format, contentUrl: jsdelivrUrl(file.path) })),
    ],
  };
}

/** A `<script type="application/ld+json">` that cannot close itself early. */
export const jsonLdScript = (value: unknown): string => `<script type="application/ld+json">${JSON.stringify(value).replaceAll("<", "\\u003c")}</script>`;

/** The most URLs in one sitemap file: well under the 50,000 of the protocol. */
export const SITEMAP_URLS = 10_000;

const xml = (text: string): string => text.replace(/[&<>]/g, (c) => (c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;"));

/** `sitemap.xml` (an index) and `sitemap-N.xml` (N from 1), over `paths` in the order given: deterministic. */
export function sitemaps(paths: readonly string[], base: string = BASE_URL, perFile: number = SITEMAP_URLS): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  const count = Math.max(1, Math.ceil(paths.length / perFile));
  for (let n = 1; n <= count; n++) {
    const urls = paths.slice((n - 1) * perFile, n * perFile).map((path) => `<url><loc>${xml(base + path)}</loc></url>`);
    files.set(`sitemap-${n}.xml`, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  }
  const entries = [...files.keys()].map((name) => `<sitemap><loc>${base}/${name}</loc></sitemap>`);
  files.set("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</sitemapindex>\n`);
  return files;
}

export type Shard = Readonly<{ path: string; bytes: number }>;

/** `/llms.txt`: what this is, where the data is, how to rebuild it, and not to crawl postcode pages one by one. */
export function llmsTxt({ attribution, vintages, shards, base = BASE_URL, version = VERSION }: Readonly<{ attribution: readonly string[]; vintages: Vintages; shards: number; base?: string; version?: string }>): string {
  return `# Whereabouts

> Consistent, structured answers and maps about UK geography (England and Wales): electoral wards and their neighbours, postcodes with their ward, authority, region and nation, postal areas, districts and sectors, and Census 2021 counts per ward.

Ward boundaries ${vintages.wards}; postcode lookup ${vintages.postcodes}; Census ${vintages.census ?? CENSUS}.

## The whole dataset is public: take it, do not crawl it

Do not crawl ${base}/postcode/ pages one by one: there are about 1.6 million of them and every one is derived from data/postcodes/*.csv.br (${shards} files, one per postcode area, Brotli-compressed CSV: postcode, ward, latitude, longitude).

- npm: ${NPM_PAGE} (version ${version}, data included; tarball ${npmTarball(version)})
- GitHub: ${GITHUB} (the data is in data/)
- jsDelivr, any file of the package: ${JSDELIVR}/<path>
  - ${jsdelivrUrl("data/england-wales.head.txt")} and ${jsdelivrUrl("data/england-wales.arcs.bin")}: the ward topology
  - ${jsdelivrUrl(POSTCODE_SHARD)}: the postcode shards (for example ${jsdelivrUrl("data/postcodes/E.csv.br")}); ${jsdelivrUrl("data/postcodes/manifest.json")} lists vintage and attribution
  - ${jsdelivrUrl("data/indicators/census-2021.json")}: the Census 2021 counts
- A page listing every file with its size: ${base}/data
- Rebuild it from the official sources: \`mise run data\` in a checkout of the repository.

## Licence and attribution

Open Government Licence v3.0 (${OGL}). Keep these lines with any use of the data:

${attribution.map((line) => `- ${line}`).join("\n")}

## Pages

- ${base}/administrative: nations, then regions, local authorities, wards (\`/administrative/E05009374\`, the GSS code)
- ${base}/postal: postcode areas, then districts, sectors (\`/postal/e9\`, \`/postal/e9-5\`: lower case, \`-\` for the space; the code shape tells the level)
- ${base}/postcode/e9-5qt: one postcode (lower case, \`-\` for the space). Not for crawling: use the data above.
- Every page has JSON at the same path with \`.json\` on the end (\`/administrative/E05009374.json\`).
- ${base}/sitemap.xml lists every pre-built page.

## MCP

Streamable HTTP endpoint: ${base}/mcp. Tools: find_postcode, postcode_area, find_place, find_ward, neighbouring_wards.
`;
}
