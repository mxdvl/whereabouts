import { deepEqual as assertEquals, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WardCode } from "./codes.ts";
import { ADMINISTRATIVE, dataFilesOf } from "./data-files.ts";
import { externalLinksFor, omittedLinks, Place } from "./external-links.ts";
import { GeographyVintage, WARD_VINTAGES } from "./vintage.ts";
import { classOf, parseWardHistory, wardHistoryFrom } from "./ward-history.ts";

/** The committed, real file: built from ONS and Nomis data once, read offline here. */
const path = new URL("../data/geography/ward-history.json", import.meta.url);
const text = readFileSync(path, "utf8");
const file = parseWardHistory(text);
const history = wardHistoryFrom(file);
const ward = (code: string) => Place.parse({ level: "ward", code });
const v = GeographyVintage.decode;
const services = (code: string) => externalLinksFor(ward(code), history).map((l) => l.service);

test("shape: nine ascending vintages, attribution, and a size budget", () => {
  assertEquals(file.vintages.length, WARD_VINTAGES.length);
  assertEquals(
    file.vintages.map((x) => GeographyVintage.encode(x)),
    WARD_VINTAGES.map((x) => GeographyVintage.encode(x)),
  );
  ok(file.attribution.some((line) => line.includes("Office for National Statistics")));
  ok(file.nomis !== undefined);
  // Compact on purpose: it ships to the Worker. Raise this only knowingly.
  ok(Buffer.byteLength(text) < 300_000, `ward-history.json is ${Buffer.byteLength(text)} bytes`);
});

test("every ward in the administrative topology is in the latest vintage", () => {
  const topology = JSON.parse(readFileSync(new URL(`../${dataFilesOf(ADMINISTRATIVE).topology}`, import.meta.url), "utf8")) as {
    objects: { wards: { geometries: { properties: { code: string } }[] } };
  };
  const codes = topology.objects.wards.geometries.map((g) => g.properties.code);
  ok(codes.length > 7000);
  assertEquals(
    codes.filter((code) => history.existsIn(WardCode.parse(code), v("2026-12")) !== true),
    [],
  );
});

test("Hackney Wick is the same ward in every vintage", () => {
  const wick = WardCode.parse("E05009374");
  for (const vintage of WARD_VINTAGES) assertEquals(history.existsIn(wick, vintage), true);
  assertEquals(classOf(file, wick), "unchanged");
  assertEquals(file.wards[wick], undefined);
});

test("E05009374 gets the Nomis link, E05015000 (new in 2026) does not, and says why", () => {
  const ince = WardCode.parse("E05015000");
  assertEquals(history.existsIn(ince, v("2022-12")), false);
  assertEquals(history.existsIn(ince, v("2026-12")), true);
  assertEquals(classOf(file, ince), "new");
  ok(services("E05009374").includes("nomis-data"));
  ok(!services("E05015000").includes("nomis-data"));
  assertEquals(omittedLinks(ward("E05009374"), history), []);
  ok(omittedLinks(ward("E05015000"), history)[0]?.includes("not in the 2022-12 wards"));
});

test("wards Nomis does not serve are in the 2022 wards but get no Nomis link", () => {
  // City of London, Isles of Scilly and the split Hunmanby & Sherburn.
  for (const code of ["E05009288", "E05011090", "E05014284"]) {
    assertEquals(history.existsIn(WardCode.parse(code), v("2022-12")), true, code);
    assertEquals(history.inNomis(WardCode.parse(code)), false, code);
    ok(!services(code).includes("nomis-data"), code);
  }
});

test("classes: renamed and inferred recodes", () => {
  assertEquals(classOf(file, WardCode.parse("E05009317")), "renamed");
  const cambridge = file.wards[WardCode.parse("E05000935")];
  assertEquals(cambridge?.class, "recoded");
  assertEquals(cambridge?.successor, "E05016331");
  assertEquals(classOf(file, WardCode.parse("E05000935")), "recoded");
});
