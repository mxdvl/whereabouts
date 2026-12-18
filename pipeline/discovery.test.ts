import { deepEqual, equal, match, ok, throws } from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { checkFileLimit, dataFiles, extras, pagePath, SITE_FILE_LIMIT, sitemapPaths } from "./discovery.ts";

function fixture(): { dir: URL; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "data-"));
  for (const d of ["postcodes", "postal", "indicators"]) mkdirSync(join(root, d));
  const attribution = ["Source: ONS OGL v3"];
  writeFileSync(join(root, "england-wales.head.txt"), JSON.stringify({ vintage: "2026-12", attribution }));
  writeFileSync(join(root, "england-wales.arcs.bin"), "abc");
  writeFileSync(join(root, "datasets.json"), "{}");
  writeFileSync(join(root, "indicators", "census-2021.json"), "{}");
  writeFileSync(join(root, "postcodes", "manifest.json"), JSON.stringify({ vintage: "2026-08", attribution: [...attribution, "Contains OS data"] }));
  for (const n of ["E", "AL"]) writeFileSync(join(root, "postcodes", `${n}.csv.br`), "zz");
  writeFileSync(join(root, "postal", "areas.head.txt"), "{}");
  writeFileSync(join(root, "postal", "areas.arcs.bin"), "{}");
  writeFileSync(join(root, "postal", "areas.topo.json"), "{}");
  return { dir: pathToFileURL(root + "/"), done: () => rmSync(root, { recursive: true, force: true }) };
}

test("page paths and the sitemap list: pages only, canonical, sorted, no sprites", () => {
  equal(pagePath("administrative/E05009374/index.html"), "/administrative/E05009374");
  equal(pagePath("index.html"), "/");
  deepEqual(sitemapPaths(["postal/e9/index.html", "maps/a.svg", "administrative/E92000001/index.html", "administrative/index.html"]), ["/", "/administrative", "/administrative/E92000001", "/data", "/postal/e9"]);
});

test("the build extras: robots.txt, llms.txt, /data and the sitemaps from a fixture, deterministic", () => {
  const { dir, done } = fixture();
  try {
    const files = ["administrative/E92000001/index.html", "postal/e9/index.html", "maps/x.svg"];
    const out = extras(files, dir);
    deepEqual(out.map((e) => e.file), ["robots.txt", "llms.txt", "data/index.html", "sitemap-1.xml", "sitemap.xml"]);
    deepEqual(extras(files, dir), out);
    const by = new Map(out.map((e) => [e.file, e.text]));
    match(by.get("robots.txt")!, /^User-agent: \*\nDisallow: \/postcode\/\n/m);
    ok(by.get("robots.txt")!.includes("Sitemap: https://whereabouts.mxdvl.com/sitemap.xml"));
    ok(by.get("robots.txt")!.length < 1000, "tiny");
    match(by.get("llms.txt")!, /2 files, one per postcode area/);
    ok(by.get("llms.txt")!.includes("Contains OS data"));
    ok(by.get("data/index.html")!.includes("data/postcodes/AL.csv.br") && by.get("data/index.html")!.includes("data/postal/areas.arcs.bin"));
    ok(!by.get("data/index.html")!.includes("topo.json"), "the unpackaged topologies are not listed");
    equal(by.get("sitemap-1.xml")!.match(/<loc>/g)!.length, 4);
    equal(dataFiles(dir).find((f) => f.path === "data/england-wales.arcs.bin")?.bytes, 3);
  } finally {
    done();
  }
});

test("the 20,000-file limit: the site of 19,256 files plus the extras stays under it, and one file over throws", () => {
  const extra = 3 + Math.ceil(19_256 / 10_000) + 1; // robots, llms, data page, sitemap files, sitemap index
  const headers = 1;
  ok(19_256 + extra + headers <= SITE_FILE_LIMIT, `${19_256 + extra + headers}`);
  checkFileLimit(SITE_FILE_LIMIT);
  throws(() => checkFileLimit(SITE_FILE_LIMIT + 1), /20000/);
});
