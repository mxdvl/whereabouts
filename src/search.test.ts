/** Search finds places at every level, on real data and offline. */
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadWards, openPostcodes } from "./node.ts";
import { onlyMatch, searchPlaces, GROUP_LIMIT } from "./search.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes() };
const HTML = { accept: "text/html" };
const JSON_ = { accept: "application/json" };
const get = (path: string, headers: Record<string, string> = {}) => handle(new Request(`https://example.test${path}`, { headers }), geo);

const levels = (q: string) => searchPlaces(geo, q).groups.map((g) => g.level);
const codes = (q: string, level: string) => searchPlaces(geo, q).groups.find((g) => g.level === level)?.items.map((i) => i.code) ?? [];
const names = (q: string, level: string) => searchPlaces(geo, q).groups.find((g) => g.level === level)?.items.map((i) => i.name) ?? [];

test("BN is the postcode area, its districts and sectors, and never Shobnall", () => {
  const r = searchPlaces(geo, "BN");
  equal(r.groups[0]!.level, "area");
  deepEqual(codes("BN", "area"), ["BN"]);
  ok(codes("BN", "district").includes("BN1") && codes("BN", "district").includes("BN11"));
  ok(codes("BN", "sector").includes("BN1 1"));
  ok(!r.groups.some((g) => g.items.some((i) => i.name === "Shobnall")));
  ok(!r.substring);
  equal(onlyMatch(r), undefined);
  ok(!names("bn", "ward").includes("Shobnall"));
});

test("BN1 lists the district first, then its siblings and the sectors", () => {
  const r = searchPlaces(geo, "BN1");
  equal(r.groups[0]!.level, "district");
  equal(codes("BN1", "district")[0], "BN1");
  ok(codes("BN1", "district").includes("BN10") && codes("BN1", "district").includes("BN11"));
  ok(codes("BN1", "sector").includes("BN1 1"));
});

test("E9 lists the district first, then its sectors; E9 5 and e95 find the sector", () => {
  equal(codes("E9", "district")[0], "E9");
  equal(searchPlaces(geo, "E9").groups[0]!.level, "district");
  ok(codes("E9", "sector").includes("E9 5"));
  for (const q of ["E9 5", "e95", " e9  5 "]) {
    equal(codes(q, "sector")[0], "E9 5", q);
    ok(!codes(q, "district").length, `${q} is no district`);
  }
});

test("BN11 is both the district and the sector BN1 1", () => {
  ok(codes("BN11", "district").includes("BN11"));
  ok(codes("BN11", "sector").includes("BN1 1"));
  deepEqual(searchPlaces(geo, "BN11").groups.slice(0, 2).map((g) => g.items[0]!.rank), ["exact", "exact"]);
});

test("a full postcode and a GSS code are one match; unknown postcodes match nothing", () => {
  equal(onlyMatch(searchPlaces(geo, "e15 2gw"))?.path, "/postcodes/E15-2GW");
  equal(onlyMatch(searchPlaces(geo, "E05009374"))?.path, "/wards/E05009374");
  equal(onlyMatch(searchPlaces(geo, "E09000012"))?.path, "/authorities/E09000012");
  equal(searchPlaces(geo, "E1 9ZZ").total, 0);
});

test("names: Hackney, Cardiff, Wales, Abbey", () => {
  const hackney = searchPlaces(geo, "Hackney");
  deepEqual(hackney.groups.map((g) => g.level), ["authority", "ward"]);
  ok(names("Hackney", "ward").every((n) => n.toLowerCase().includes("hackney")));
  deepEqual(codes("Cardiff", "authority"), ["W06000015"]);
  equal(onlyMatch(searchPlaces(geo, "Cardiff"))?.path, "/authorities/W06000015");
  deepEqual(levels("Wales"), ["nation", "ward"]);
  ok(names("Abbey", "ward").length > 10 && levels("Abbey").join() === "ward");
  equal(onlyMatch(searchPlaces(geo, "hackney wick"))?.path, "/wards/E05009374");
});

test("names match at the start of a word; substrings only as a last resort, and say so", () => {
  ok(!names("bn", "ward").includes("Shobnall"));
  const inside = searchPlaces(geo, "obnal");
  ok(inside.substring && names("obnal", "ward").includes("Shobnall"));
  ok(!searchPlaces(geo, "Hackney").substring);
});

test("ranking: exact before prefix, in a group and between groups", () => {
  const r = searchPlaces(geo, "Hackney");
  equal(r.groups[0]!.items[0]!.rank, "exact");
  ok(r.groups[1]!.items.every((i) => i.rank === "prefix"));
  const bn1 = searchPlaces(geo, "BN1").groups.find((g) => g.level === "district")!.items;
  deepEqual(bn1.map((i) => i.rank), bn1.map((i) => i.rank).toSorted());
});

test("groups are capped with an honest total", () => {
  const units = searchPlaces(geo, "BN1").groups.find((g) => g.level === "postcode")!;
  equal(units.items.length, GROUP_LIMIT);
  ok(units.total > GROUP_LIMIT);
});

test("results page: grouped headings, numbered lists, no parentheses, muted context", async () => {
  for (const q of ["BN", "Hackney", "Wales", "BN1"]) {
    const body = await (await get(`/search?q=${q}`, HTML)).text();
    const main = body.slice(body.indexOf("<main"), body.indexOf("</main>"));
    ok(!/<ul>/.test(main), `${q}: places are listed in <ol>`);
    ok(/<ol><li><a href="\/[a-z]+\/[^"]+">[^<]+<\/a>/.test(main), q);
    for (const [, h] of main.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)) ok(!/[()]|\d/.test(h!.replace(/<[^>]*>/g, "").replace(q, "")) , `${q}: heading ${h}`);
    ok(!/\([^)]*\)/.test(main), `${q}: no parentheses`);
    ok(main.includes('class="muted"'));
  }
  const bn = await (await get("/search?q=BN", HTML)).text();
  ok(bn.indexOf("Postcode areas") < bn.indexOf("Postcode districts") && !bn.includes("Shobnall"));
  const capped = await (await get("/search?q=BN1", HTML)).text();
  ok(/Showing the first 25 of [\d,]+\. Narrow your search\./.test(capped));
  ok(capped.includes("Postcode districts") && !/>(Other|Also|More|Related)</.test(capped));
});

test("/search redirects only for one match, and JSON lists the groups", async () => {
  equal((await get("/search?q=BN")).status, 200);
  equal((await get("/search?q=E15%202GW")).status, 302);
  equal((await get("/search?q=Cardiff")).status, 302);
  const json: any = await (await get("/search?q=Wales", JSON_)).json();
  equal(json.status, "found");
  equal(json.query, "Wales");
  deepEqual(json.groups.map((g: any) => g.level), ["nation", "ward"]);
  const item = json.groups[0].items[0];
  equal(item.url, "https://example.test/nations/W92000004");
  deepEqual(Object.keys(item).toSorted(), ["code", "level", "name", "path", "url"]);
  ok(json.vintage && json.attribution);
});
