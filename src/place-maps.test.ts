/** The maps of places, on real data and offline: deterministic, every place a link, the key adds up, the cap is stated. */
import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type Level } from "./places.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { toPng } from "./png.ts";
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
  for (const kind of ["nations", "areas"] as const) equal(indexMap(geo, kind)!.svg, indexMap(geo, kind)!.svg, kind);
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
    // Postcode dots are never links.
    ok(!links.some((l) => l.href.startsWith("/postcodes/")), `${level} ${code}: a postcode is a link`);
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

test("the heaviest page of each kind renders within the CPU budget", async () => {
  const get = (path: string) => handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), geo);
  const heavy = [["authority", "E06000065"], ["region", "E12000008"], ["nation", "E92000001"], ["area", "B"], ["area", "BN"], ["district", "NE61"], ["sector", "B97 5"]] as const;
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
  for (const index of ["/nations", "/areas"]) equal(((await (await get(index, "text/html")).text()).match(/<svg role="img"/g) ?? []).length, 1, index);
});
