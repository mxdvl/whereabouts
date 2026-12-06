/** The maps of places, on real data and offline: deterministic, every place a link, the key adds up, the cap is stated. */
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, postalCodes, postcodesIn, type Level } from "./places.ts";
import { MAX_DOTS, MAX_LINKED_DOTS, nationsMap, placeMapFor, postcodesInWard, sampleEvenly } from "./place-maps.ts";
import { toPng } from "./png.ts";
import { renderAreasMap, shadingBins } from "./render-places.ts";
import { createServer } from "./server.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Level, code: string) => placeAt(geo, level, code)!;
const MAPS: readonly (readonly [Level, string])[] = [
  ["nation", "E92000001"], ["nation", "W92000004"], ["region", "E12000007"], ["region", "E12000008"], ["authority", "E09000012"], ["authority", "W06000015"],
  ["area", "BN"], ["area", "CF"], ["district", "E9"], ["district", "CF10"], ["sector", "E9 5"], ["sector", "CF10 3"],
];

const anchors = (svg: string) => [...svg.matchAll(/<a href="([^"]*)" aria-label="([^"]*)">/g)].map((m) => ({ href: m[1]!, name: m[2]! }));
const texts = (svg: string) => [...svg.matchAll(/<text ([^>]*)>([\s\S]*?)<\/text>/g)].map((m) => ({ attrs: m[1]!, text: m[2]!.replaceAll("</tspan>", " ").replace(/<[^>]*>/g, "").trim() }));

test("a map is the same bytes every time", () => {
  for (const [level, code] of MAPS) {
    equal(placeMapFor(geo, at(level, code))!.svg, placeMapFor(geo, at(level, code))!.svg, `${level} ${code}`);
  }
  equal(nationsMap(geo)!.svg, nationsMap(geo)!.svg);
});

test("every place on a map is a link, and the links go to pages that exist", () => {
  for (const [level, code] of MAPS) {
    const map = placeMapFor(geo, at(level, code), { embedded: true })!;
    const links = anchors(map.svg);
    ok(links.length > 1, `${level} ${code} has links`);
    for (const { href } of links) {
      const [, section, param] = href.split("/");
      const target = placeAt(geo, ({ nations: "nation", regions: "region", authorities: "authority", wards: "ward", areas: "area", districts: "district", sectors: "sector", postcodes: "postcode" } as const)[section as "nations"], decodeURIComponent(param!));
      equal(target?.path, href, `${level} ${code}: ${href} resolves`);
    }
    // Names drawn in the main layer (not the faint context) are link names.
    const names = links.map((l) => l.name);
    for (const { attrs, text } of texts(map.svg)) {
      if (!attrs.includes('class="t th"')) continue;
      ok(names.some((n) => n.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&lt;", "<").startsWith(text.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replace(/\s+/g, " ")) || n.includes(text.replaceAll("&amp;", "&"))), `${level} ${code}: label ${text} is a link`);
    }
    // The context is faint and never a link.
    ok(!/<g class="ol"[^>]*><a/.test(map.svg));
    equal((map.svg.match(/<svg /g) ?? []).length, 1);
  }
});

test("a map without a boundary says so in one sentence, and never draws one", () => {
  for (const [level, code] of MAPS) {
    const { caption } = placeMapFor(geo, at(level, code))!;
    if (["area", "district", "sector"].includes(level)) {
      ok(caption?.startsWith(`A postcode ${level} has no official boundary, so none is drawn`), `${level} ${code} caption: ${caption}`);
    } else equal(caption, undefined, `${level} ${code} needs no caption`);
  }
});

test("the shading key adds up: every area in exactly one bin, and the key names every bin", () => {
  for (const counts of [[1], [1, 1, 1], [1, 2, 3, 4, 5, 6, 7], [5, 5, 5, 9, 100, 1000, 2, 2, 3], Array.from({ length: 97 }, (_, i) => (i * i) % 41 + 1)]) {
    const { bins, binOf } = shadingBins(counts);
    equal(bins.reduce((n, b) => n + b.areas, 0), counts.length);
    ok(bins.length <= 5 && bins.length >= 1);
    for (const c of counts) ok(bins[binOf(c)]!.from <= c && c <= bins[binOf(c)]!.to);
    deepEqual(bins.map((b) => b.from), bins.map((b) => b.from).toSorted((a, b) => a - b));
  }
  for (const [level, code, unit] of [["district", "E9", "ward"], ["area", "BN", "local authorit"]] as const) {
    const { svg } = placeMapFor(geo, at(level, code))!;
    const drawn = (svg.match(/<path class="h\d"/g) ?? []).length;
    const keyed = [...svg.matchAll(new RegExp(`\\u00b7 ([\\d,]+) ${unit}`, "g"))].reduce((n, m) => n + Number(m[1]!.replaceAll(",", "")), 0);
    ok(drawn > 1);
    equal(keyed, drawn, `${level} ${code}: the key counts every shaded area`);
    ok(/Shaded by the postcodes in each (ward|local authority)/.test(svg));
  }
});

test("a district's key links to the pages of its sectors", () => {
  const { svg } = placeMapFor(geo, at("district", "E9"))!;
  const sectors = [...postalCodes(geo, "E").sectors.keys()].filter((s) => s.startsWith("E9 "));
  const hrefs = anchors(svg).map((a) => a.href);
  for (const sector of sectors) ok(hrefs.includes(`/sectors/${sector.replace(" ", "-")}`), `${sector} is linked`);
});

test("dots are capped, evenly and deterministically, and the cap is in the caption", () => {
  const items = Array.from({ length: 1000 }, (_, i) => i);
  const sample = sampleEvenly(items, 300);
  equal(sample.length, 300);
  equal(sample[0], 0);
  deepEqual(sample, sampleEvenly(items, 300));
  ok(sample.every((v, i) => i === 0 || v > sample[i - 1]!));
  equal(sampleEvenly(items, 2000), items);

  let capped = 0;
  for (const [level, area] of [["sector", "E"], ["district", "E"], ["sector", "B"], ["district", "B"]] as const) {
    const { sectors, districts } = postalCodes(geo, area);
    const [code, n] = [...(level === "sector" ? sectors : districts)].sort((a, b) => b[1] - a[1])[0]!;
    const cap = level === "sector" ? MAX_LINKED_DOTS : MAX_DOTS;
    const { caption, svg } = placeMapFor(geo, at(level, code))!;
    if (n > cap) {
      capped++;
      ok(caption!.includes(`It shows ${cap.toLocaleString("en-GB")} of ${n.toLocaleString("en-GB")} postcodes`), caption);
      if (level === "sector") equal(anchors(svg).filter((a) => a.href.startsWith("/postcodes/")).length <= cap, true);
    } else ok(!caption!.includes("It shows"), `${code} is not capped`);
  }
  ok(capped >= 1, "a real sector or district over the cap was checked");
  // And one that fits is never described as sampled.
  ok(!placeMapFor(geo, at("sector", "E9 5"))!.caption!.includes("It shows"));
});

test("no parenthesised numbers in a map or its caption, and no invented boundary or script in the text", () => {
  for (const [level, code] of MAPS) {
    const { svg, caption, name } = placeMapFor(geo, at(level, code))!;
    for (const { text } of texts(svg)) ok(!/\([^)]*\d[^)]*\)/.test(text), `${level} ${code}: "${text}"`);
    ok(!/\(/.test(`${caption ?? ""}${name}`), `${level} ${code} caption`);
    ok(!/<script|javascript:|onclick/i.test(svg));
  }
});

test("a map rasterises to a PNG", () => {
  for (const [level, code] of MAPS.filter((_, i) => i % 3 === 0)) {
    const png = toPng(placeMapFor(geo, at(level, code))!.svg);
    equal(Buffer.from(png.subarray(1, 4)).toString(), "PNG");
    ok(png.length > 5_000);
  }
});

test("postcodes in a ward are found through its areas", () => {
  const wick = postcodesInWard(geo, "E05009374");
  ok(wick.length > 50 && wick.every((r) => r.ward === "E05009374"));
  equal(postcodesInWard(geo, "not a ward").length, 0);
  ok(postcodesIn(geo, at("district", "E9")).every((r) => r.postcode.startsWith("E9 ")));
});

test("dots outside the map are left out and the SVG stays compact", () => {
  const square = { type: "Polygon" as const, coordinates: [[[0, 0], [1000, 0], [1000, 1000], [0, 1000], [0, 0]]] };
  const dots = Array.from({ length: 3000 }, (_, i) => ({ position: [(i * 7) % 1500, (i * 13) % 1000] as const }));
  const svg = renderAreasMap({ title: "t", subtitle: "s", attribution: [], areas: [{ name: "A", outline: square, href: "/wards/E05000001" }], dots: [{ colour: 0, dots }], fit: { minE: 0, minN: 0, maxE: 1000, maxN: 1000 } });
  ok(svg.length < 60_000, `${svg.length} bytes`);
  equal((svg.match(/<path class="d0"/g) ?? []).length, 1);
});

test("the heaviest page of each kind renders within the CPU budget", async () => {
  const get = (path: string) => handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), geo);
  const heavy = [["authority", "E06000065"], ["region", "E12000008"], ["nation", "E92000001"], ["area", "B"], ["district", "NE61"], ["sector", "B97 5"]] as const;
  for (const [level, code] of heavy) {
    const path = at(level, code).path;
    await get(path);
    const start = performance.now();
    const body = await (await get(path)).text();
    const ms = performance.now() - start;
    const svg = /<svg[\s\S]*?<\/svg>/.exec(body)![0].length;
    console.log(`${path}: ${ms.toFixed(0)} ms, svg ${(svg / 1024).toFixed(0)} KB`);
    ok(ms < 500, `${path} took ${ms} ms`);
    ok(svg < 400_000, `${path} svg is ${svg} bytes`);
  }
});

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ ...geo, rasterise: toPng }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}
type Block = { type: string; text?: string; mimeType?: string };
const call = async (client: Client, name: string, args: Record<string, unknown>) => (await client.callTool({ name, arguments: args })) as { content: Block[]; structuredContent: unknown };

test("postcode_area and find_place give a PNG of the map, and the JSON never carries SVG", async () => {
  const client = await connect();
  for (const code of ["BN", "E9", "E9 5"]) {
    const result = await call(client, "postcode_area", { code });
    ok(result.content.some((b) => b.type === "image" && b.mimeType === "image/png"), `${code} has a PNG`);
    ok(result.content.find((b) => b.type === "text")!.text!.includes("no official boundary"));
    ok(!JSON.stringify(result.structuredContent).includes("<svg"));
  }
  const one = await call(client, "find_place", { query: "E12000007" });
  ok(one.content.some((b) => b.type === "image"), "a single match gets its map");
  const many = await call(client, "find_place", { query: "Abbey" });
  ok(!many.content.some((b) => b.type === "image"), "several matches get none");
  ok(!JSON.stringify(one.structuredContent).includes("<svg"));
});

test("pages carry the map and JSON does not", async () => {
  const get = (path: string, accept: string) => handle(new Request(`https://example.test${path}`, { headers: { accept } }), geo);
  for (const [level, code] of MAPS) {
    const path = at(level, code).path;
    const body = await (await get(path, "text/html")).text();
    equal((body.match(/<svg role="img" aria-label="[^"]+"/g) ?? []).length, 1, `${path} has one map`);
    ok(!(await (await get(path, "application/json")).text()).includes("<svg"));
  }
  const nations = await (await get("/nations", "text/html")).text();
  equal((nations.match(/<svg role="img"/g) ?? []).length, 1);
});
