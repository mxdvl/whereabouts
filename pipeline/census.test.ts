import { deepEqual as assertEquals, ok, rejects } from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { batches, checkBatchCsv, header, nomisUrl, OAS_PER_REQUEST, plan } from "./census-fetch.ts";
import { type CensusInput, writeCensus } from "./census.ts";
import { CENSUS_TABLES } from "./census-tables.ts";
import { Registry } from "../src/datasets.ts";
import { type FieldPath, fieldValue, IndicatorStore } from "../src/datasets.ts";

/** Real Nomis OA21 counts for the 40 OAs the lookup assigns to Hackney Wick (committed sample). */
const Fixture = z.object({
  ward: z.string(),
  lad: z.string(),
  oas: z.array(z.string()),
  tables: z.record(z.string(), z.record(z.string(), z.record(z.string(), z.number()))),
});
const fixture = Fixture.parse(JSON.parse(await readFile(new URL("./fixtures/hackney-wick.json", import.meta.url), "utf8")));

type Tweak = (table: string, oa: string, category: string, value: number) => number | undefined;

async function setup(tweak: Tweak = (_t, _o, _c, value) => value) {
  const dir = await mkdtemp(join(tmpdir(), "whereabouts-census-"));
  const lookupCsv = join(dir, "lookup.csv");
  await writeFile(lookupCsv, ["OA21CD,WD26CD,WD26NM,LAD26CD,LAD26NM,ObjectId", ...fixture.oas.map((oa, i) => `${oa},${fixture.ward},Hackney Wick,${fixture.lad},Hackney,${i + 1}`)].join("\n"));
  const files = [];
  for (const table of CENSUS_TABLES) {
    const rows = fixture.oas.flatMap((oa) =>
      table.cells.flatMap(({ code }) => {
        const value = tweak(table.table, oa, code, fixture.tables[table.table]![oa]![code]!);
        return value === undefined ? [] : [`"${oa}","${code}",${value}`];
      }),
    );
    const path = join(dir, `${table.table}.csv`);
    await writeFile(path, [header(table), ...rows].join("\n"));
    files.push({ table, path });
  }
  const input: CensusInput = {
    lookupCsv,
    files,
    // One ward with OAs, one City of London ward with none.
    knownWards: [fixture.ward, "E05009289"],
    dataDir: join(dir, "data"),
    lookup: { year: 2026, month: 5 },
    fetchedAt: Temporal.Instant.from("2026-12-05T10:00:00Z"),
    maxNoDataWardShare: 0.6,
  };
  return { dir, input };
}

test("Hackney Wick: the 40 OAs sum to 12,310 residents, within 0.5% of the published 12,306", async () => {
  const { input } = await setup();
  const stats = await writeCensus(input);
  assertEquals(stats.oas, 40);

  const store = IndicatorStore.parse(JSON.parse(await readFile(join(input.dataDir, stats.file), "utf8")));
  // ward, authority, England and Wales (and England) have data; no-OA ward and Wales are absent, never null or zero
  assertEquals(Object.keys(store.areas), [fixture.ward, fixture.lad, "E92000001", "K04000001"]);
  assertEquals(fieldValue(store, fixture.ward, "population.total" as FieldPath), 12310);
  assertEquals(fieldValue(store, "E05009289", "population.total" as FieldPath), undefined);
  assertEquals(fieldValue(store, "W92000004", "population.total" as FieldPath), undefined);
  assertEquals(Object.keys(store.areas[fixture.ward as keyof typeof store.areas]!), ["population", "health", "ethnicity", "tenure", "cars"]);
  assertEquals(stats.file, "indicators/census-2021.json");
  assertEquals(stats.noData, ["E05009289", "W92000004"]);
});

test("the registry record is stamped with method, vintages, lookup and attribution", async () => {
  const { input } = await setup();
  await writeCensus(input);
  const text = await readFile(join(input.dataDir, "datasets.json"), "utf8");
  const [dataset] = Registry.parse(JSON.parse(text)).datasets;
  assertEquals(dataset?.method, "oa21-sum-to-wd26");
  assertEquals(dataset?.sourceGeography, "OA21");
  assertEquals(dataset?.outputGeography, "WD26");
  assertEquals(dataset?.aggregatedTo, ["LAD26", "CTRY", "EW"]);
  ok(
    dataset?.caveats.some((c) => c.includes("small numbers") || c.includes("Small numbers")),
    "the small-number rule is in the caveats",
  );
  ok(
    dataset?.caveats.some((c) => c.includes("best fit")),
    "best-fit geography is in the caveats",
  );
  assertEquals(dataset?.vintage.toString(), "2021-03-21");
  assertEquals(dataset?.lookupVintage?.toString(), "2026-05");
  assertEquals(dataset?.attribution[0], "Source: Office for National Statistics licensed under the Open Government Licence v.3.0");
  assertEquals(dataset?.smallNumbers, { denominatorBelow: 100, percentDecimals: 0 });
  assertEquals(dataset?.data.noData, ["E05009289", "W92000004"]);
  assertEquals(
    dataset?.indicators.map((i) => i.key),
    ["population", "health", "ethnicity", "tenure", "noCar"],
  );
  // Running again with the same inputs gives byte-identical files (small diffs).
  await writeCensus(input);
  assertEquals(await readFile(join(input.dataDir, "datasets.json"), "utf8"), text);
});

test("a build that disagrees with the published ward figure writes nothing", async () => {
  const { input } = await setup((table, _oa, category, value) => (table === "TS001" && category === "0" ? value * 2 : value));
  await rejects(writeCensus(input), /E05009374 residents: OA sum 24620 differs from published 12306/);
  await rejects(readFile(join(input.dataDir, "datasets.json")), /ENOENT/);
});

test("negative, missing and inconsistent counts are refused", async () => {
  await rejects(writeCensus((await setup((t, o, c, v) => (t === "TS045" && o === fixture.oas[0] && c === "1" ? -1 : v))).input), /not whole numbers or are negative/);
  await rejects(writeCensus((await setup((t, o, _c, v) => (t === "TS054" && o === fixture.oas[3] ? undefined : v))).input), /counts, expected/);
  await rejects(writeCensus((await setup((t, _o, c, v) => (t === "TS021" && c === "1004" ? v * 10 : v))).input), /exceeds ethnicityTotal|ethnicityAsian\+/);
});

test("too many wards without OAs (a wrong lookup) is refused by default", async () => {
  const {
    input: { maxNoDataWardShare: _, ...input },
  } = await setup();
  await rejects(writeCensus(input), /1 of 2 wards have no OAs/);
});

test("a ward in the lookup that is not in the boundaries is refused", async () => {
  const { input } = await setup();
  await rejects(writeCensus({ ...input, knownWards: ["E05009289"] }), /lookup wards are not in the boundaries/);
});

test("batches are sorted, bounded and cover every OA once", () => {
  const oas = Array.from({ length: 2001 }, (_, i) => `E00${String(2000 - i).padStart(6, "0")}`);
  const plan = batches(oas);
  assertEquals(
    plan.map((b) => b.oas.length),
    [800, 800, 401],
  );
  assertEquals(
    plan.flatMap((b) => b.oas),
    [...oas].toSorted(),
  );
});

test("Nomis request: dimension, cells and OAs are in the URL, and responses are checked", () => {
  const table = CENSUS_TABLES[1];
  const batch = { index: 0, oas: ["E00009190", "E00009191"] };
  const url = nomisUrl(table, batch.oas);
  ok(url.startsWith("https://www.nomisweb.co.uk/api/v01/dataset/NM_2055_1.data.csv?"));
  ok(url.includes("c2021_health_6=0,1,2"));
  ok(url.includes("geography=E00009190,E00009191"));
  ok(url.includes("measures=20100"));
  const rows = batch.oas.flatMap((oa) => ["0", "1", "2"].map((c) => `"${oa}","${c}",5`));
  assertEquals(checkBatchCsv(table, batch, [header(table), ...rows].join("\n")), 6);
  let message = "";
  try {
    checkBatchCsv(table, batch, [header(table), ...rows.slice(1)].join("\n"));
  } catch (error) {
    message = String(error);
  }
  ok(/expected 6 rows/.test(message));
  try {
    checkBatchCsv(table, batch, "<!DOCTYPE HTML>");
  } catch (error) {
    message = String(error);
  }
  ok(/unexpected header/.test(message));
});

test("a full request fits the Nomis cap and URL length; the plan counts requests", () => {
  const widest = Math.max(...CENSUS_TABLES.map((t) => t.cells.length));
  ok(OAS_PER_REQUEST * widest <= 25_000);
  const url = nomisUrl(
    CENSUS_TABLES[2],
    Array.from({ length: OAS_PER_REQUEST }, (_, i) => `E00${String(i).padStart(6, "0")}`),
  );
  ok(url.length < 10_000, `URL is ${url.length} bytes`);
  assertEquals(plan(188_880), { batches: 237, requests: 1_185, rows: 3_022_080 });
});
