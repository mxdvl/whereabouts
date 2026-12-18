import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { CORE_FILES, datasetJsonLd, jsonLdScript, llmsTxt, sitemaps, temporalCoverage } from "./dataset.ts";
import { dataPage, landingPage } from "./pages.ts";
import { BASE_URL } from "./places.ts";

const vintages = { wards: "2026-12", postcodes: "2026-08" } as const;
const attribution = ["Source: Office for National Statistics licensed under the Open Government Licence v.3.0", "Contains OS data © Crown copyright and database right 2026"];
const provenance = { vintage: vintages, attribution };

test("Dataset JSON-LD is valid JSON with the fields schema.org asks for, and every URL starts from the base URL or a named host", () => {
  const ld = datasetJsonLd({ vintages, attribution, version: "1.2.3" }) as any;
  const parsed = JSON.parse(JSON.stringify(ld));
  equal(parsed["@type"], "Dataset");
  for (const field of ["name", "description", "license", "creator", "spatialCoverage", "temporalCoverage", "distribution", "url"]) ok(parsed[field] !== undefined, field);
  equal(parsed.url, `${BASE_URL}/data`);
  equal(parsed.spatialCoverage.name, "England and Wales");
  equal(parsed.temporalCoverage, "2021-03-21/2026-12");
  match(parsed.license, /open-government-licence\/version\/3/);
  const urls: string[] = parsed.distribution.map((d: any) => d.contentUrl);
  ok(urls.includes("https://registry.npmjs.org/@mxdvl/whereabouts/-/whereabouts-1.2.3.tgz"));
  ok(urls.some((u) => u.startsWith("https://github.com/mxdvl/whereabouts")));
  for (const file of CORE_FILES) ok(urls.includes(`https://cdn.jsdelivr.net/npm/@mxdvl/whereabouts/${file.path}`), file.path);
  equal(temporalCoverage({ ...vintages, census: "2021-03-21" }), "2021-03-21/2026-12");
});

test("JSON-LD in a page cannot close its own script", () => {
  const out = jsonLdScript({ name: "</script><script>alert(1)</script>" });
  equal(out.match(/<\/script>/g)?.length, 1);
  ok(out.startsWith('<script type="application/ld+json">'));
});

test("the home page and /data carry the Dataset JSON-LD and stay free of executable scripts", () => {
  for (const page of [landingPage(BASE_URL, provenance).text, dataPage([{ path: "data/postcodes/E.csv.br", title: "E", format: "x", bytes: 12_345 }], provenance).text]) {
    const blocks = [...page.matchAll(/<script([^>]*)>/g)];
    deepEqual(blocks.map((b) => b[1]), [' type="application/ld+json"']);
    ok(JSON.parse(/<script[^>]*>(.*?)<\/script>/s.exec(page)![1]!)["@type"] === "Dataset");
  }
  const data = dataPage([{ path: "data/postcodes/E.csv.br", title: "E", format: "x", bytes: 12_345 }], provenance).text;
  match(data, /<li><a href="https:\/\/cdn\.jsdelivr\.net\/npm\/@mxdvl\/whereabouts\/data\/postcodes\/E\.csv\.br">data\/postcodes\/E\.csv\.br<\/a> <span class="muted">— 12 kB<\/span><\/li>/);
});

test("sitemaps: an index and files of at most the given size, absolute canonical URLs, deterministic", () => {
  const paths = Array.from({ length: 25 }, (_, i) => `/administrative/E0500${String(i).padStart(4, "0")}`);
  const a = sitemaps(paths, BASE_URL, 10);
  deepEqual([...a.keys()].toSorted(), ["sitemap-1.xml", "sitemap-2.xml", "sitemap-3.xml", "sitemap.xml"]);
  equal(a.get("sitemap-1.xml")!.match(/<loc>/g)!.length, 10);
  equal(a.get("sitemap-3.xml")!.match(/<loc>/g)!.length, 5);
  match(a.get("sitemap-1.xml")!, new RegExp(`<loc>${BASE_URL}/administrative/E05000000</loc>`));
  match(a.get("sitemap.xml")!, new RegExp(`<loc>${BASE_URL}/sitemap-2\\.xml</loc>`));
  deepEqual([...sitemaps(paths, BASE_URL, 10)], [...a]);
  equal(sitemaps([], BASE_URL).size, 2, "an empty site still has an index and one file");
  ok(!sitemaps(["/a&b"], BASE_URL).get("sitemap-1.xml")!.includes("a&b"), "escaped");
});

test("llms.txt names the dataset, the licence, the files, how to rebuild, and asks not to crawl /postcode/", () => {
  const text = llmsTxt({ attribution, vintages, shards: 106, version: "1.2.3" });
  for (const needle of ["@mxdvl/whereabouts", "https://github.com/mxdvl/whereabouts", "https://cdn.jsdelivr.net/npm/@mxdvl/whereabouts/data/postcodes/<AREA>.csv.br", "england-wales.arcs.bin", "census-2021.json", "mise run data", "Open Government Licence", `${BASE_URL}/mcp`, ".json", "Do not crawl", "/postcode/", "data/postcodes/*.csv.br", attribution[0]!]) ok(text.includes(needle), needle);
});
