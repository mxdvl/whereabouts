import { deepEqual as assertEquals, ok } from "node:assert/strict";
import { test } from "node:test";
import { WardCode } from "./codes.ts";
import { bodyProblem, externalLinksFor, NOT_OFFERED, omittedLinks, Place } from "./external-links.ts";
import { GeographyVintage, NOMIS_WARD_VINTAGE, WARD_VINTAGES } from "./vintage.ts";
import { type WardHistory, wardHistoryFrom, WardHistoryFile } from "./ward-history.ts";

const ward = (code: string) => Place.parse({ level: "ward", code });
const authority = Place.parse({ level: "authority", code: "E09000012", name: "Hackney" });
const nation = Place.parse({ level: "nation", code: "E92000001" });

const WickCode = WardCode.parse("E05009374");
const InceCode = WardCode.parse("E05015000");
const HACKNEY_WICK = ward("E05009374");
const INCE = ward("E05015000");

/** Stable ward: in 2022 and 2026. Ince: new in 2026. Other vintages: unknown. */
const history: WardHistory = {
  existsIn: (code, vintage) => {
    if (!WARD_VINTAGES.some((v) => Temporal.PlainYearMonth.compare(v, vintage) === 0)) return undefined;
    const old = Temporal.PlainYearMonth.compare(vintage, GeographyVintage.decode("2026-05")) < 0;
    return code === "E05009374" || !old;
  },
  inNomis: (code) => code === "E05009374",
};

const services = (links: readonly { service: string }[]) => links.map((l) => l.service);

test("places parse by level and reject codes of the wrong kind", () => {
  ok(!Place.safeParse({ level: "ward", code: "E09000012" }).success);
  ok(!Place.safeParse({ level: "authority", code: "E05009374" }).success);
  ok(!Place.safeParse({ level: "nation", code: "E05009374" }).success);
  ok(Place.safeParse({ level: "nation", code: "W92000004" }).success);
});

test("stable ward E05009374 gets every link including Nomis, at the 2022 ward vintage", () => {
  const links = externalLinksFor(HACKNEY_WICK, history);
  assertEquals(services(links), [
    "ons-explore", "findthatpostcode", "findthatpostcode-json", "wikidata", "wikidata-search", "mapit", "nomis-data",
  ]);
  const nomis = links.find((l) => l.service === "nomis-data")!;
  ok(nomis.url.includes("geography=E05009374"));
  assertEquals(nomis.vintage?.toString(), NOMIS_WARD_VINTAGE.toString());
  assertEquals(nomis.validate, "body");
  assertEquals(omittedLinks(HACKNEY_WICK, history), []);
});

test("ward E05015000, new in 2026, gets no Nomis link and the page says why", () => {
  const links = externalLinksFor(INCE, history);
  ok(!services(links).includes("nomis-data"));
  const explore = links.find((l) => l.service === "ons-explore")!;
  ok(explore.caveat?.includes("not in the 2022-12 wards"));
  ok(services(links).includes("mapit"));
});

test("without history, ward Nomis links are omitted, conservatively, and the caveat says so", () => {
  const links = externalLinksFor(HACKNEY_WICK);
  ok(!services(links).includes("nomis-data"));
  ok(links.find((l) => l.service === "ons-explore")!.caveat?.includes("without ward history"));
  assertEquals(omittedLinks(HACKNEY_WICK).length, 1);
});

test("history with no list for 2022 omits the Nomis link too", () => {
  const unknown: WardHistory = { existsIn: () => undefined, inNomis: () => undefined };
  ok(!services(externalLinksFor(HACKNEY_WICK, unknown)).includes("nomis-data"));
});

test("authorities and nations get Nomis data, with no history", () => {
  for (const place of [authority, nation]) {
    const links = externalLinksFor(place);
    ok(services(links).includes("nomis-data"));
    ok(!services(links).includes("nomis-lmp"));
    assertEquals(links.find((l) => l.service === "nomis-data")!.vintage, undefined);
    assertEquals(omittedLinks(place), []);
  }
  ok(NOT_OFFERED["nomis-lmp"]?.includes("landing page"));
});

test("nations have no Wikidata or MapIt link (MapIt answers 404 for E92000001)", () => {
  const found = services(externalLinksFor(nation));
  ok(!found.includes("mapit"));
  ok(!found.includes("wikidata"));
  ok(found.includes("ons-explore"));
});

test("every link is https, dated, and says how to validate it", () => {
  for (const place of [HACKNEY_WICK, INCE, authority, nation]) {
    for (const item of externalLinksFor(place, history)) {
      ok(item.url.startsWith("https://"), item.url);
      ok(item.url.includes(place.code));
      ok(["status", "body"].includes(item.validate));
      assertEquals(item.verifiedAt.toString(), "2026-12-05");
    }
  }
});

test("MapIt declares its generation vintage", () => {
  const mapit = externalLinksFor(authority).find((l) => l.service === "mapit")!;
  assertEquals(mapit.vintage?.toString(), "2026-05");
  ok(mapit.caveat?.includes("quota"));
});

test("LGBCE is not offered, with the reason on record", () => {
  ok(NOT_OFFERED["lgbce"]?.includes("name slug"));
  ok(!externalLinksFor(authority).some((l) => l.url.includes("lgbce")));
});

test("body checks catch what the status cannot", () => {
  const csv = "GEOGRAPHY_CODE,GEOGRAPHY_NAME,OBS_VALUE\nE05009374,Hackney Wick,12306\n";
  assertEquals(bodyProblem("nomis-data", "E05009374", csv), undefined);
  ok(bodyProblem("nomis-data", "E05015000", "") !== undefined);
  ok(bodyProblem("nomis-data", "E05015000", "\n") !== undefined);
  assertEquals(bodyProblem("findthatpostcode-json", "E05009374", '{"code":"E05009374"}'), undefined);
  ok(bodyProblem("findthatpostcode-json", "E05009374", "{}") !== undefined);
  assertEquals(bodyProblem("wikidata-search", "E05009374", '{"searchinfo":{"totalhits":1}}'), undefined);
  ok(bodyProblem("wikidata-search", "E05009374", '{"searchinfo":{"totalhits":0}}') !== undefined);
  assertEquals(bodyProblem("ons-explore", "E05009374", ""), undefined);
});

const file = WardHistoryFile.decode({
  attribution: ["x"],
  vintages: ["2022-12", "2026-12"],
  from: "2022-12",
  to: "2026-12",
  stable: ["E05009374"],
  nomis: { vintage: "2022-12", source: "test", checked: "2026-12-06" },
  wards: {
    E05015000: { first: 1 },
    E05000935: { names: "Cambridge", last: 0, class: "recoded", successor: "E05016331" },
    E05009288: { nomis: false },
  },
});

test("a ward history file answers existsIn, with unknown vintages as undefined", () => {
  const real = wardHistoryFrom(file);
  const v = GeographyVintage.decode;
  assertEquals(real.existsIn(WickCode, v("2022-12")), true);
  assertEquals(real.existsIn(InceCode, v("2022-12")), false);
  assertEquals(real.existsIn(InceCode, v("2026-12")), true);
  assertEquals(real.existsIn(InceCode, v("2024-05")), undefined);
  assertEquals(services(externalLinksFor(HACKNEY_WICK, real)).includes("nomis-data"), true);
  assertEquals(services(externalLinksFor(INCE, real)).includes("nomis-data"), false);
  // In the 2022 wards but not served by Nomis (City of London): no link either.
  const city = WardCode.parse("E05009288");
  assertEquals(real.existsIn(city, v("2022-12")), true);
  assertEquals(services(externalLinksFor(ward("E05009288"), real)).includes("nomis-data"), false);
});
