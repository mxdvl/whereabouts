import { deepEqual as assertEquals, ok, rejects, throws } from "node:assert/strict";
import { mock, test } from "node:test";
import { WardCode } from "../src/codes.ts";
import { GeographyVintage } from "../src/vintage.ts";
import { compactRanges, expandRanges, wardHistoryFrom, WardHistoryFile } from "../src/ward-history.ts";
import { toFile } from "./json.ts";
import {
  buildWardHistory,
  fetchRows,
  KNOWN_2022_TO_2026,
  type Row,
  summarise,
  type VintageRows,
  WARD_LAYERS,
} from "./ward-history.ts";

const rows = (...pairs: readonly (readonly [string, string])[]): readonly Row[] =>
  pairs.map(([code, name]) => ({ code: WardCode.parse(code), name }));
const at = (vintage: string, list: readonly Row[]): VintageRows => ({ vintage: GeographyVintage.decode(vintage), rows: list });

const FIXTURE = [
  at(
    "2022-12",
    rows(
      ["E05009374", "Hackney Wick"],
      ["E05009317", "Bethnal Green"],
      ["E05000935", "Cambridge"],
      ["E05000001", "Abbey"],
      ["E05000002", "Abbey"],
      ["E05000009", "Gone"],
    ),
  ),
  at("2023-05", rows(["E05009317", "Bethnal Green"], ["E05000935", "Cambridge"], ["E05099999", "Passing"], ["E05000001", "Abbey"], ["E05000002", "Abbey"], ["E05000009", "Gone"])),
  at(
    "2026-12",
    rows(
      ["E05009374", "Hackney Wick"],
      ["E05009317", "Bethnal Green East"],
      ["E05016331", "Cambridge"],
      ["E05015000", "Ince"],
      ["E05100001", "Abbey"],
    ),
  ),
];
const LATEST = ["E05009374", "E05009317", "E05016331", "E05015000", "E05100001"];

test("the layers cover every vintage we know, oldest first", () => {
  assertEquals(WARD_LAYERS.length, 9);
  assertEquals(WARD_LAYERS.map((l) => l.vintage), WARD_LAYERS.map((l) => l.vintage).toSorted());
});

const NOMIS = { vintage: "2022-12", source: "test", checked: "2026-12-06", notServed: [WardCode.parse("E05009317")] } as const;

test("lifecycle: stable ranges, compact entries, and the classes", () => {
  const history = buildWardHistory(FIXTURE, LATEST, NOMIS);
  assertEquals(history.vintages, ["2022-12", "2023-05", "2026-12"]);
  assertEquals([history.from, history.to], ["2022-12", "2026-12"]);
  const { wards } = history;
  // Hackney Wick is absent in the middle here, so it is not stable: its gap is an index, its name is left out (it is in `to`).
  assertEquals(wards["E05009374"], { missing: [1] });
  assertEquals(history.stable, []);
  assertEquals(wards["E05009317"], { names: ["Bethnal Green", "Bethnal Green East"], class: "renamed", nomis: false });
  assertEquals(wards["E05000935"], { names: "Cambridge", last: 1, class: "recoded", successor: "E05016331" });
  assertEquals(wards["E05016331"], { first: 2 });
  assertEquals(wards["E05015000"], { first: 2 });
  // "Abbey" is not unique: no guess is made.
  assertEquals(wards["E05000001"], { names: "Abbey", last: 1 });
  assertEquals(wards["E05000009"], { names: "Gone", last: 1 });
  assertEquals(wards["E05099999"], { names: "Passing", first: 1, last: 1 });
  assertEquals(Object.keys(wards), Object.keys(wards).toSorted());
  assertEquals(history.nomis, { vintage: "2022-12", source: "test", checked: "2026-12-06" });
});

test("a ward in every vintage under one name is stable, as a range", () => {
  const same = (vintage: string) => at(vintage, rows(["E05000001", "A"], ["E05000002", "B"], ["E05000003", "C"], ["E05000007", "D"]));
  const history = buildWardHistory([same("2022-12"), same("2026-12")], ["E05000001"]);
  assertEquals(history.stable, ["E05000001-E05000003", "E05000007"]);
  assertEquals(history.wards, {});
});

test("recodes compare the name at each end, not an intermediate name", () => {
  const inputs = [
    at("2022-12", rows(["E05000001", "Old"])),
    at("2023-05", rows(["E05000050", "Interim"])),
    at("2026-12", rows(["E05000050", "Old"])),
  ];
  const history = buildWardHistory(inputs, ["E05000050"]);
  assertEquals(history.wards["E05000001"], { names: "Old", last: 0, class: "recoded", successor: "E05000050" });
});

test("ranges round trip", () => {
  const codes = ["E05000001", "E05000002", "E05000004", "W05000009", "W05000010"];
  assertEquals(compactRanges(codes), ["E05000001-E05000002", "E05000004", "W05000009-W05000010"]);
  assertEquals(expandRanges(compactRanges(codes)), codes);
});

test("the summary counts what the research counted", () => {
  assertEquals(summarise(buildWardHistory(FIXTURE, LATEST)), {
    kept: 2,
    renamed: 1,
    retired: 4,
    new: 3,
    recodedCandidates: 1,
  });
  ok(KNOWN_2022_TO_2026.kept + KNOWN_2022_TO_2026.retired > KNOWN_2022_TO_2026.new);
});

test("guards: a topology code missing from the latest vintage, no wards, wrong order", () => {
  throws(() => buildWardHistory(FIXTURE, [...LATEST, "E05777777"]), /E05777777/);
  throws(() => buildWardHistory([at("2022-12", [])], []), /no wards/);
  throws(() => buildWardHistory([FIXTURE[2]!, FIXTURE[0]!], []), /ascending/);
});

test("the written file parses, answers existsIn and is a stable text", () => {
  const history = buildWardHistory(FIXTURE, LATEST, NOMIS);
  const text = toFile(history);
  assertEquals(text, toFile(buildWardHistory(FIXTURE, LATEST, NOMIS)));
  ok(text.includes('\n    "E05009374": {"missing":[1]}'));
  const file = WardHistoryFile.decode(JSON.parse(text));
  const real = wardHistoryFrom(file);
  const v = GeographyVintage.decode;
  const wick = WardCode.parse("E05009374");
  assertEquals(real.existsIn(wick, v("2022-12")), true);
  assertEquals(real.existsIn(wick, v("2023-05")), false);
  assertEquals(real.existsIn(WardCode.parse("E05015000"), v("2022-12")), false);
  assertEquals(real.existsIn(WardCode.parse("E05015000"), v("2026-12")), true);
  assertEquals(real.existsIn(WardCode.parse("E05000935"), v("2026-12")), false);
  assertEquals(real.existsIn(wick, v("2024-05")), undefined);
  // Nomis: in the 2022 wards, but listed as not served.
  assertEquals(real.inNomis(WardCode.parse("E05009317")), false);
  assertEquals(real.inNomis(WardCode.parse("E05000935")), true);
  assertEquals(real.inNomis(WardCode.parse("E05015000")), false);
});

test("fetchRows pages through a fake layer without geometry and checks the count", async () => {
  const urls: string[] = [];
  const total = 5;
  const code = (n: number) => `E050${String(n).padStart(5, "0")}`;
  const fake = (claimed: number) =>
    mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
      const url = new URL(String(input));
      urls.push(url.toString());
      if (!url.pathname.endsWith("/query")) {
        return Response.json({
          maxRecordCount: 2,
          fields: [
            { name: "FID", type: "esriFieldTypeOID" },
            { name: "WD22CD", type: "esriFieldTypeString" },
            { name: "WD22NM", type: "esriFieldTypeString" },
          ],
        });
      }
      if (url.searchParams.get("returnCountOnly")) return Response.json({ count: claimed });
      const offset = Number(url.searchParams.get("resultOffset"));
      const size = Number(url.searchParams.get("resultRecordCount"));
      const features = Array.from({ length: Math.max(0, Math.min(size, total - offset)) }, (_, i) => ({
        attributes: { WD22CD: code(offset + i), WD22NM: `Ward ${offset + i}` },
      }));
      return Response.json({ features });
    });

  const good = fake(total);
  const result = await fetchRows("https://example.test/WD_DEC_2022_UK_NC/FeatureServer/0", { retries: 0 });
  assertEquals(result.length, total);
  ok(urls.every((u) => !u.includes("outSR")));
  ok(urls.some((u) => u.includes("returnGeometry=false")));
  // describe + count + 3 pages
  assertEquals(urls.length, 5);
  good.mock.restore();

  const short = fake(total + 1);
  await rejects(fetchRows("https://example.test/x/FeatureServer/0", { retries: 0 }), /Expected 6 rows/);
  short.mock.restore();
});
