/** Search finds places at every level, on real data and offline. */
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadWards, openPostcodes } from "./node.ts";
import { onlyMatch, searchPlaces, GROUP_LIMIT } from "./search.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes() };
/** HTML at the path, JSON at the path with `.json` (before any query). */
const HTML = "html";
const JSON_ = "json";
const get = (path: string, mode: "html" | "json" = "html") => handle(new Request(`https://example.test${mode === "json" ? path.replace(/^([^?]*)/, "$1.json") : path}`), geo);

const levels = (q: string) => searchPlaces(geo, q).groups.map((g) => g.level);
const codes = (q: string, level: string) =>
  searchPlaces(geo, q)
    .groups.find((g) => g.level === level)
    ?.items.map((i) => i.code) ?? [];
const names = (q: string, level: string) =>
  searchPlaces(geo, q)
    .groups.find((g) => g.level === level)
    ?.items.map((i) => i.name) ?? [];

/** Every listed result as `level:code`, in order. */
const listed = (q: string) => searchPlaces(geo, q).groups.flatMap((g) => g.items.map((i) => `${i.level}:${i.name}`));
const shownLevels = (q: string) => levels(q).join();

test("BN is the area BN and the ward Shobnall, nothing else", () => {
  deepEqual(listed("BN"), ["area:BN", "ward:Shobnall"]);
  equal(onlyMatch(searchPlaces(geo, "BN")), undefined);
  deepEqual(listed("bn"), ["area:BN", "ward:Shobnall"]);
});

test("BN1 is the district and its sibling districts, not the sectors under it", () => {
  equal(shownLevels("BN1"), "district");
  const districts = codes("BN1", "district");
  equal(districts[0], "BN1");
  ok(districts.includes("BN10") && districts.includes("BN11"));
});

test("E9 is the district, not its sectors; E9 5 is the sector, not its postcodes", () => {
  equal(shownLevels("E9"), "district");
  ok(codes("E9", "district").includes("E9"));
  for (const q of ["E9 5", "e95", " e9  5 "]) {
    deepEqual(listed(q), ["sector:E9 5"], q);
    equal(onlyMatch(searchPlaces(geo, q))?.path, "/postal/e9-5", q);
  }
});

test("BN11 is both the district and the sector BN1 1: neither descends from the other", () => {
  deepEqual(listed("BN11"), ["district:BN11", "sector:BN1 1"]);
});

test("a full postcode and a GSS code are one match; unknown postcodes match nothing", () => {
  equal(onlyMatch(searchPlaces(geo, "e15 2gw"))?.path, "/postal/e15-2gw");
  equal(onlyMatch(searchPlaces(geo, "E05009374"))?.path, "/administrative/E05009374");
  equal(onlyMatch(searchPlaces(geo, "E09000012"))?.path, "/administrative/E09000012");
  equal(searchPlaces(geo, "E1 9ZZ").total, 0);
});

test("Hackney is the authority alone; Cardiff too; Wales is the nation and the ward in England", () => {
  deepEqual(listed("Hackney"), ["authority:Hackney"]);
  equal(onlyMatch(searchPlaces(geo, "Hackney"))?.path, "/administrative/E09000012");
  equal(onlyMatch(searchPlaces(geo, "Cardiff"))?.path, "/administrative/W06000015");
  deepEqual(listed("Wales"), ["nation:Wales", "ward:Wales"]);
  equal(onlyMatch(searchPlaces(geo, "hackney wick"))?.path, "/administrative/E05009374");
});

test("Abbey lists the wards, exact before word-start before contains, alphabetical within a tier", () => {
  const r = searchPlaces(geo, "abbey");
  equal(r.groups.map((g) => g.level).join(), "ward");
  const items = r.groups[0]!.items;
  ok(items.length > 10 && items[0]!.name === "Abbey");
  const tiers = items.map((i) => i.rank);
  deepEqual(
    tiers,
    tiers.toSorted((a, b) => ["exact", "prefix", "substring"].indexOf(a) - ["exact", "prefix", "substring"].indexOf(b)),
  );
  ok(tiers.includes("exact") && tiers.includes("prefix"));
  // `heath` has all three tiers (a ward named Heath, words starting Heath, words containing it).
  const wick = searchPlaces(geo, "heath", "ward").groups.find((g) => g.level === "ward")!.items;
  for (const tier of ["exact", "prefix", "substring"])
    ok(
      wick.some((i) => i.rank === tier),
      tier,
    );
  deepEqual(
    wick.map((i) => i.rank),
    wick.map((i) => i.rank).toSorted((a, b) => ["exact", "prefix", "substring"].indexOf(a) - ["exact", "prefix", "substring"].indexOf(b)),
  );
  for (const tier of ["exact", "prefix", "substring"]) {
    const n = wick.filter((i) => i.rank === tier).map((i) => i.name);
    deepEqual(
      n,
      n.toSorted((a, b) => a.localeCompare(b, "en")),
      tier,
    );
  }
});

test("a mid-word match is weak, not absent: Shobnall is listed for bn, last", () => {
  const r = searchPlaces(geo, "bn");
  const wards = r.groups.find((g) => g.level === "ward")!;
  deepEqual(
    wards.items.map((i) => [i.name, i.rank]),
    [["Shobnall", "substring"]],
  );
  equal(r.groups.at(-1)!.level, "ward");
  ok(names("obnal", "ward").includes("Shobnall"));
});

test("groups are capped, say how many, and show=wards lists them all", async () => {
  const wards = searchPlaces(geo, "Abbey").groups[0]!;
  ok(wards.total > 25);
  equal(wards.shown, GROUP_LIMIT);
  equal(wards.showAllPath, "/search?q=Abbey&show=wards");
  const all = searchPlaces(geo, "Abbey", "ward").groups[0]!;
  equal(all.shown, all.total);
  equal(all.showAllPath, undefined);
  const page = await (await get("/search?q=Abbey", HTML)).text();
  ok(page.includes(`Showing the first 25 of ${wards.total} wards.`));
  ok(page.includes(`<a href="/search?q=Abbey&amp;show=wards">Show all ${wards.total} wards</a>`));
  ok(!/narrow/i.test(page));
  const full = await (await get("/search?q=Abbey&show=wards", HTML)).text();
  equal([...full.slice(full.indexOf("<ol>")).matchAll(/<li>/g)].length, wards.total);
  ok(!full.includes("Showing the first"));
});

test("results page: grouped headings, numbered lists, no parentheses, muted context", async () => {
  for (const q of ["BN", "BN1", "Wales", "Abbey", "BN11"]) {
    const body = await (await get(`/search?q=${q}`, HTML)).text();
    const main = body.slice(body.indexOf("<main"), body.indexOf("</main>"));
    ok(!/<ul>/.test(main), `${q}: places are listed in <ol>`);
    ok(/<ol><li><a href="\/[a-z]+\/[^"]+">[^<]+<\/a>/.test(main), q);
    for (const [, h] of main.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)) ok(!/[()]|\d/.test(h!.replace(/<[^>]*>/g, "").replace(q, "")), `${q}: heading ${h}`);
    ok(!/\([^)]*\)/.test(main), `${q}: no parentheses`);
    ok(main.includes('class="muted"') && /class="muted">— /.test(main));
    ok(!/>(Other|Also|More|Related)</.test(main));
  }
  const bn = await (await get("/search?q=BN", HTML)).text();
  ok(bn.indexOf("Postcode areas") < bn.indexOf("Wards") && bn.includes("Shobnall") && !bn.includes("Postcode districts"));
});

test("/search redirects when one result remains; JSON carries total, shown and showAllPath", async () => {
  equal((await get("/search?q=BN")).status, 200);
  for (const q of ["E15%202GW", "Cardiff", "Hackney", "E9%205", "E05009374"]) equal((await get(`/search?q=${q}`)).status, 302, q);
  equal((await get("/search?q=Hackney")).headers.get("location"), "/administrative/E09000012");
  const json: any = await (await get("/search?q=Wales", JSON_)).json();
  equal(json.status, "found");
  equal(json.query, "Wales");
  ok(!("substring" in json));
  deepEqual(
    json.groups.map((g: any) => g.level),
    ["nation", "ward"],
  );
  deepEqual(Object.keys(json.groups[0]).toSorted(), ["items", "label", "level", "shown", "total"]);
  const item = json.groups[0].items[0];
  equal(item.url, "https://example.test/administrative/W92000004");
  deepEqual(Object.keys(item).toSorted(), ["code", "level", "name", "path", "url"]);
  const abbey: any = await (await get("/search?q=Abbey", JSON_)).json();
  const g = abbey.groups[0];
  equal(g.shown, 25);
  ok(g.total > 25 && g.items.length === 25);
  equal(g.showAllPath, "/search?q=Abbey&show=wards");
  const all: any = await (await get(g.showAllPath, JSON_)).json();
  equal(all.groups[0].shown, g.total);
  equal(all.groups[0].showAllPath, undefined);
  ok(json.vintage && json.attribution);
});

test("every search example on the landing page resolves", async () => {
  const { EXAMPLES } = await import("./examples.ts");
  for (const e of EXAMPLES.filter((x) => x.path.startsWith("/search"))) {
    const res = await get(e.path, HTML);
    ok(res.status === 200 || (res.status === 302 && (await get(res.headers.get("location")!)).status === 200), e.path);
  }
});

test("Welsh names find authorities, regions and nations, with or without accents", () => {
  equal(onlyMatch(searchPlaces(geo, "Caerdydd"))?.path, "/administrative/W06000015");
  equal(onlyMatch(searchPlaces(geo, "Ynys Môn"))?.path, "/administrative/W06000001");
  equal(onlyMatch(searchPlaces(geo, "ynys mon"))?.path, "/administrative/W06000001");
  equal(onlyMatch(searchPlaces(geo, "Abertawe"))?.path, "/administrative/W06000011");
  deepEqual(codes("Casnewydd", "authority"), ["W06000022"]);
  ok(codes("Cymru", "nation").includes("W92000004"));
  deepEqual(codes("Lloegr", "nation"), ["E92000001"]);
  equal(onlyMatch(searchPlaces(geo, "Llundain"))?.path, "/administrative/E12000007");
  equal(onlyMatch(searchPlaces(geo, "De Ddwyrain Lloegr"))?.path, "/administrative/E12000008");
  // The result is the same place under its English name: the names and codes in the output do not change.
  deepEqual(names("Caerdydd", "authority"), ["Cardiff"]);
});
