import { deepEqual as assertEquals, rejects } from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { brotliDecompressSync } from "node:zlib";
import { resolveColumns, writePostcodes } from "./postcodes.ts";

const HEADER = "pcds,doterm,wd26cd,lad26cd,rgn26cd,ctry26cd,lat,long";
const release = { service: "NSPL_TEST", year: 2026, month: 8 };

async function fixture(rows: readonly string[]) {
  const dir = await mkdtemp(join(tmpdir(), "whereabouts-"));
  const csv = join(dir, "nspl.csv");
  await writeFile(csv, [HEADER, ...rows].join("\n"));
  return { csv, out: join(dir, "out") };
}

test("columns are found by pattern, whatever the vintage suffix", () => {
  assertEquals(resolveColumns(["pcds", "doterm", "wd27cd", "lad27cd", "rgn27cd", "ctry27cd", "lat", "long", "oa21cd"]).ward, "wd27cd");
  assertEquals(resolveColumns(["pcds", "doterm", "wd26cd", "lad26cd", "rgn26cd", "ctry26cd", "lat", "long"]).country, "ctry26cd");
});

test("a missing column is an error", () => {
  try {
    resolveColumns(["pcds"]);
    throw new Error("should have thrown");
  } catch (error) {
    assertEquals(/Expected one terminated column/.test(String(error)), true);
  }
});

test("guards stop a bad build before anything is written", async () => {
  const { csv, out } = await fixture([
    "E9 5QT,,E05009374,E09000012,E12000007,E92000001,51.54641,-0.02355",
    "BT1 1AA,,E05009374,E09000012,E12000007,E92000001,51.5,-0.1", // NI postcode that slipped into England
  ]);
  await rejects(writePostcodes(csv, out, release, new Map([["E05009374", "E09000012"]]), { minRows: 1 }), /Northern Ireland/);
  await rejects(readFile(join(out, "manifest.json")), /ENOENT/);
});

test("a download that is far too small is refused", async () => {
  const { csv, out } = await fixture(["E9 5QT,,E05009374,E09000012,E12000007,E92000001,51.54641,-0.02355"]);
  await rejects(writePostcodes(csv, out, release, new Map([["E05009374", "E09000012"]])), /only 1 postcodes/);
});

test("filters, rounds and writes one brotli file per area", async () => {
  const { csv, out } = await fixture([
    "E9 5QT,,E05009374,E09000012,E12000007,E92000001,51.546409,-0.023551",
    "E9 5QS,,E05009374,E09000012,E12000007,E92000001,51.5,-0.1",
    "E9 5QU,202001,E05009374,E09000012,E12000007,E92000001,51.54,-0.02", // terminated
    "EH1 1AA,,S13002843,S12000036,S99999999,S92000003,55.95,-3.19", // Scotland
    "E9 5QV,,E05009374,E09000012,E12000007,E92000001,99.999999,0.000000", // no grid reference
    "CF10 1AA,,W05000001,W06000015,W99999999,W92000004,51.48,-3.18",
  ]);
  const stats = await writePostcodes(
    csv,
    out,
    release,
    new Map([
      ["E05009374", "E09000012"],
      ["W05000001", "W06000015"],
    ]),
    { minRows: 1 },
  );
  assertEquals(stats, { rows: 3, areas: 2, unknownWardPostcodes: 0 });
  const read = async (area: string) =>
    brotliDecompressSync(await readFile(join(out, `${area}.csv.br`)))
      .toString()
      .trimEnd()
      .split("\n");
  assertEquals(await read("E"), ["E9 5QS,E05009374,51.50000,-0.10000", "E9 5QT,E05009374,51.54641,-0.02355"]);
  assertEquals(await read("CF"), ["CF10 1AA,W05000001,51.48000,-3.18000"]);
  const manifest = JSON.parse(await readFile(join(out, "manifest.json"), "utf8"));
  assertEquals(manifest.vintage, "2026-08");
  assertEquals(manifest.areas.E.rows, 2);
  assertEquals(manifest.authorities, { E09000012: "E12000007", W06000015: "W92000004" });
  assertEquals(manifest.wardAreas, { E05009374: "E=2", W05000001: "CF=1" });
  assertEquals(
    manifest.attribution.some((line: string) => line.includes("Royal Mail")),
    true,
  );
});
