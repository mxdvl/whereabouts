import { deepEqual as assertEquals, ok, rejects, throws } from "node:assert/strict";
import { mock, test } from "node:test";
import { WardCode } from "../src/codes.ts";
import { GeographyVintage } from "../src/vintage.ts";
import { wardHistoryFrom, WardHistoryFile } from "../src/ward-history.ts";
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

test("lifecycle: names, first and last vintage, and the classes", () => {
  const history = buildWardHistory(FIXTURE, LATEST);
  assertEquals(history.vintages, ["2022-12", "2023-05", "2026-12"]);
  assertEquals([history.from, history.to], ["2022-12", "2026-12"]);
  const { wards } = history;
  // Stable ward, absent in the middle: written compactly, with its gap.
  assertEquals(wards["E05009374"], { names: "Hackney Wick", missing: ["2023-05"] });
  assertEquals(wards["E05009317"], { names: ["Bethnal Green", "Bethnal Green East"], class: "renamed" });
  assertEquals(wards["E05000935"], { names: "Cambridge", last: "2023-05", class: "recoded", successor: "E05016331", inferred: true });
  assertEquals(wards["E05016331"], { names: "Cambridge", first: "2026-12", class: "new" });
  assertEquals(wards["E05015000"], { names: "Ince", first: "2026-12", class: "new" });
  // "Abbey" is not unique: no guess is made.
  assertEquals(wards["E05000001"], { names: "Abbey", last: "2023-05", class: "retired" });
  assertEquals(wards["E05000009"], { names: "Gone", last: "2023-05", class: "retired" });
  assertEquals(wards["E05099999"], { names: "Passing", first: "2023-05", last: "2023-05", class: "retired" });
  assertEquals(Object.keys(wards), Object.keys(wards).toSorted());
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
  const history = buildWardHistory(FIXTURE, LATEST);
  const text = toFile(history);
  assertEquals(text, toFile(buildWardHistory(FIXTURE, LATEST)));
  ok(text.includes('\n    "E05009374": {"names":"Hackney Wick","missing":["2023-05"]}'));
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
