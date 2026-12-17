import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { loadWards, openPostcodes } from "./node.ts";
import { ancestors, areas, findTyped, levelOfPath, linksFor, nations, parseTyped, pathFor, placeAt, postcodesIn, type Place } from "./places.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes() };
const at = (level: Place["level"], code: string) => placeAt(geo, level, code)!;

test("typed codes are told apart whatever the case or spacing", () => {
  deepEqual(parseTyped("e"), { level: "area", code: "E" });
  deepEqual(parseTyped("e9"), { level: "district", code: "E9" });
  deepEqual(parseTyped("e9 5"), { level: "sector", code: "E9 5" });
  deepEqual(parseTyped("E9-5"), { level: "sector", code: "E9 5" });
  deepEqual(parseTyped("e95"), { level: "district", code: "E95" });
  deepEqual(parseTyped("E15 2GW"), { level: "postcode", code: "E15 2GW" });
  equal(parseTyped("hello!"), undefined);
  equal(findTyped(geo, "e95")?.code, "E9 5", "E95 is no district, so it is the sector E9 5");
  equal(findTyped(geo, "n19")?.level, "district");
});

test("paths use plural nouns and hyphenated codes", () => {
  equal(pathFor("sector", "E9 5"), "/postal/e9-5");
  equal(placeAt(geo, "sector", "e9-5")?.path, "/postal/e9-5");
  equal(placeAt(geo, "postcode", "e15-2gw")?.path, "/postcode/e15-2gw");
  equal(placeAt(geo, "district", "ZZ99"), undefined);
});

test("Hackney Wick sits in Hackney, London, England, and its postcodes in E9 and E15", () => {
  const ward = at("ward", "E05009374");
  deepEqual(ancestors(geo, ward).map((p) => p.name), ["England", "London", "Hackney"]);
  const { contains } = linksFor(geo, ward).links;
  ok(contains.districts?.some((l) => l.path === "/postal/e9" && (l.count ?? 0) > 0));
  ok(contains.sectors?.some((l) => l.path === "/postal/e9-5"));
});

test("Wales is its own nation, with authorities directly below", () => {
  const wales = nations(geo).find((n) => n.name === "Wales")!;
  const down = linksFor(geo, wales).links.contains.authorities!;
  equal(down.length, 22);
  deepEqual(Object.keys(linksFor(geo, wales).links.contains), ["authorities"]);
  deepEqual(ancestors(geo, down[0]!).map((p) => p.name), ["Wales"]);
});

test("every ward resolves to an authority, a region or nation, and a nation", () => {
  for (const ward of geo.wards.wards) {
    const chain = ancestors(geo, at("ward", ward.code));
    ok(chain.length >= 2 && chain[0]!.level === "nation", `${ward.code} ${chain.map((p) => p.code)}`);
  }
});

test("parents and contains agree, and neighbours are mutual, at every level that has them", () => {
  const places: Place[] = [...nations(geo), ...areas(geo)];
  const seen = new Set<string>();
  const queue = [...places];
  while (queue.length > 0 && seen.size < 4000) {
    const current = queue.shift()!;
    if (seen.has(current.path)) continue;
    seen.add(current.path);
    const { links } = linksFor(geo, current);
    for (const child of Object.values(links.contains).flat()) {
      if (child.level !== "postcode" && child.level !== "ward") queue.push(child);
      const back = linksFor(geo, child).links.parents[current.level];
      // Natural children name this place as the parent of their level; overlaps (a ward's districts) need not.
      if (back !== undefined) equal(back.path, current.path, `${child.path} has ${current.path} as ${current.level}`);
    }
    for (const next of Object.values(links.neighbours).flat()) {
      ok(Object.values(linksFor(geo, next).links.neighbours).flat().some((l) => l.path === current.path), `${next.path} is not mutual with ${current.path}`);
    }
  }
  ok(seen.size > 1000);
});

test("authority neighbours cross a boundary and are mutual", () => {
  const hackney = linksFor(geo, at("authority", "E09000012")).links.neighbours.authorities!.map((l) => l.name);
  ok(hackney.includes("Tower Hamlets") && hackney.includes("Haringey"));
});

test("a sector lists its postcodes, capped", () => {
  const sector = at("sector", "E9 5");
  const set = linksFor(geo, sector);
  equal(set.postcodesTotal, postcodesIn(geo, sector).length);
  ok(set.links.contains.postcodes!.length <= set.postcodesTotal!);
});

test("paths: /administrative/<GSS code> /postal/<lowercase code> and /postcode/<lowercase code>, the code shape telling the level", () => {
  equal(pathFor("ward", "E05009374"), "/administrative/E05009374");
  equal(pathFor("authority", "E09000012"), "/administrative/E09000012");
  equal(pathFor("nation", "W92000004"), "/administrative/W92000004");
  equal(pathFor("area", "HP"), "/postal/hp");
  equal(pathFor("district", "HP11"), "/postal/hp11");
  equal(pathFor("sector", "HP11 1"), "/postal/hp11-1");
  equal(pathFor("postcode", "HP11 1AA"), "/postcode/hp11-1aa");
  for (const [code, level] of [["E05009374", "ward"], ["E06000060", "authority"], ["E07000096", "authority"], ["E08000001", "authority"], ["E09000012", "authority"], ["W06000015", "authority"], ["E12000007", "region"], ["E92000001", "nation"], ["W92000004", "nation"]] as const) {
    equal(levelOfPath("administrative", code), level, code);
  }
  for (const [code, level] of [["hp", "area"], ["e", "area"], ["hp11", "district"], ["ec1a", "district"], ["hp11-1", "sector"], ["ec1a-1", "sector"]] as const) {
    equal(levelOfPath("postal", code), level, code);
  }
  for (const bad of ["HP11", "hp 11", "hp11-1a", "hp11-", "hp111-1", "e05009374", "hp11-1aa"]) equal(levelOfPath("postal", bad), undefined, bad);
  equal(levelOfPath("postcode", "hp11-1aa"), "postcode");
  for (const bad of ["hp11-1", "hp11", "HP11-1AA", "hp11-1a"]) equal(levelOfPath("postcode", bad), undefined, bad);
  for (const bad of ["e05009374", "E05009374 ", "E1", "hp", "S12000033"]) equal(levelOfPath("administrative", bad), undefined, bad);
  equal(levelOfPath("wards", "E05009374"), undefined);
});
