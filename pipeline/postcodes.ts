import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { z } from "zod";
import { type Cached, OFFLINE } from "./cache.ts";
import { postcodeAttribution } from "./attribution.ts";
import { count, query, sqlIdentifier, sqlString, withDuckDB } from "./duckdb.ts";
import { toFile } from "./json.ts";
import { DATA_DIR } from "./paths.ts";
import { NSPL_CSV, fetchNspl } from "./nspl.ts";
import { YearMonthCodec } from "../src/temporal.ts";
import { loadWards } from "../src/node.ts";

export const POSTCODES_DIR = join(DATA_DIR, "postcodes");

/** Column names carry the vintage (`wd26cd`), so find them by pattern. */
const COLUMNS = {
  postcode: /^pcds$/,
  terminated: /^doterm$/,
  ward: /^wd\d\dcd$/,
  country: /^ctry\d\dcd$/,
  lad: /^lad\d\dcd$/,
  region: /^rgn\d\dcd$/,
  lat: /^lat$/,
  long: /^long$/,
} as const;

export function resolveColumns(names: readonly string[]): Record<keyof typeof COLUMNS, string> {
  const find = (key: keyof typeof COLUMNS) => {
    const matches = names.filter((name) => COLUMNS[key].test(name));
    if (matches.length !== 1) throw new Error(`Expected one ${key} column, found [${matches}]`);
    return matches[0]!;
  };
  return { postcode: find("postcode"), terminated: find("terminated"), ward: find("ward"), country: find("country"), lad: find("lad"), region: find("region"), lat: find("lat"), long: find("long") };
}

/** ONS publishes no names in the lookup, so the nine English regions and two nations are listed here (GSS codes are stable). */
export const REGION_NAMES: Readonly<Record<string, string>> = {
  E12000001: "North East",
  E12000002: "North West",
  E12000003: "Yorkshire and The Humber",
  E12000004: "East Midlands",
  E12000005: "West Midlands",
  E12000006: "East of England",
  E12000007: "London",
  E12000008: "South East",
  E12000009: "South West",
};
export const NATION_NAMES: Readonly<Record<string, string>> = { E92000001: "England", W92000004: "Wales" };
/** NSPL's "no region" code, which is what every Welsh row carries. */
const NO_REGION = "W99999999";

export type PostcodeRelease = Readonly<{ service: string; year: number; month: number }>;

export type PostcodeStats = Readonly<{ rows: number; areas: number; unknownWardPostcodes: number }>;

/**
 * Format of each area file, one postcode per line, sorted:
 * `E9 5QT,E05009374,51.54641,-0.02355` (postcode, ward, latitude, longitude to 5 dp ~ 1 m).
 * Measured against alternatives (see issue #1): brotli on sorted text beats a
 * trie layout and delta-coded coordinates, and Node can read it with no dependency.
 */
export const FORMAT = "postcode,ward,latitude,longitude";

const brotli = (text: string) =>
  brotliCompressSync(text, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 },
  });

const Row = z.tuple([z.string(), z.string(), z.string(), z.string()]);

/**
 * England and Wales live postcodes -> `<outDir>/<AREA>.csv.br` (one file per
 * postcode area, so the server loads only the area it needs) and a manifest.
 * Offline and deterministic. Every guard must hold or nothing is written.
 */
export async function writePostcodes(
  csv: string,
  outDir: string,
  release: PostcodeRelease,
  /** Every ward in the boundaries, with the local authority district it belongs to. */
  knownWards: ReadonlyMap<string, string>,
  /** England and Wales have ~1.6M live postcodes; far fewer means a bad download. */
  { minRows = 1_000_000 }: Readonly<{ minRows?: number }> = {},
): Promise<PostcodeStats> {
  return withDuckDB(async (db) => {
    const source = `read_csv(${sqlString(csv)}, all_varchar=true)`;
    const header = await query(db, z.object({ column_name: z.string() }), `describe select * from ${source}`);
    const col = resolveColumns(header.map((h) => h.column_name));
    const id = (key: keyof typeof col) => sqlIdentifier(col[key]);

    // Live postcodes in England and Wales with a real grid reference
    // (NSPL uses latitude 99.999999 for "no coordinates").
    await db.run(`create table postcodes as
      select ${id("postcode")} as postcode,
             regexp_extract(${id("postcode")}, '^[A-Z]+', 0) as area,
             ${id("ward")} as ward,
             ${id("lad")} as lad,
             case when ${id("country")} = 'W92000004' then 'W92000004' else ${id("region")} end as parent,
             printf('%.5f', ${id("lat")}::double) as lat,
             printf('%.5f', ${id("long")}::double) as long
      from ${source}
      where (${id("terminated")} is null or ${id("terminated")} = '')
        and ${id("country")} in ('E92000001', 'W92000004')
        and ${id("lat")}::double < 90`);

    const guards: Readonly<Record<string, string>> = {
      "duplicate postcodes": `select count(*) - count(distinct postcode) as n from postcodes`,
      "badly shaped postcodes": `select count(*) as n from postcodes where not regexp_matches(postcode, '^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$')`,
      "Northern Ireland (BT) postcodes": `select count(*) as n from postcodes where postcode like 'BT%'`,
      "badly shaped ward codes": `select count(*) as n from postcodes where ward is null or not regexp_matches(ward, '^[EW]05[0-9]{6}$')`,
      "locations outside England and Wales": `select count(*) as n from postcodes where lat::double not between 49 and 56 or long::double not between -7 and 2.5`,
    };
    const failures: string[] = [];
    for (const [name, sql] of Object.entries(guards)) {
      const n = await count(db, sql);
      if (n > 0) failures.push(`${n} ${name}`);
    }
    const rows = await count(db, `select count(*) as n from postcodes`);
    if (rows < minRows) failures.push(`only ${rows} postcodes`);
    if (failures.length > 0) throw new Error(`Postcode checks failed: ${failures.join("; ")}`);

    const wardRows = await query(db, z.object({ ward: z.string(), n: z.coerce.number() }), `select ward, count(*) as n from postcodes group by ward`);
    const unknownWardPostcodes = wardRows.filter((w) => !knownWards.has(w.ward)).reduce((sum, w) => sum + w.n, 0);
    if (unknownWardPostcodes / rows > 0.005) {
      throw new Error(`${unknownWardPostcodes} postcodes (${((100 * unknownWardPostcodes) / rows).toFixed(2)}%) are in wards missing from the boundaries`);
    }

    // Authority -> region (nation for Wales, which has no regions: GLOSSARY.md "Nation").
    const parents = await query(db, z.object({ lad: z.string(), parents: z.array(z.string()) }), `select lad, list(distinct parent) as parents from postcodes group by lad`);
    const authorities: Record<string, string> = {};
    for (const { lad, parents: found } of parents) {
      const [parent, ...others] = found;
      if (parent === undefined || others.length > 0) failures.push(`${lad} is in ${found.length} regions`);
      else if ((!(parent in REGION_NAMES) && !(parent in NATION_NAMES)) || parent === NO_REGION) failures.push(`${lad} has no known region (${parent})`);
      else authorities[lad] = parent;
    }
    const orphans = [...new Set([...knownWards.values()].filter((lad) => !(lad in authorities)))];
    if (orphans.length > 0) failures.push(`authorities of wards that resolve to no region: ${orphans.join(", ")}`);
    if (failures.length > 0) throw new Error(`Postcode checks failed: ${failures.join("; ")}`);
    const usedRegions = new Set(Object.values(authorities));

    // Ward -> postcode areas with counts, so a ward page loads only the area files it needs.
    const wardAreaRows = await query(
      db,
      z.object({ ward: z.string(), area: z.string(), n: z.coerce.number() }),
      `select ward, area, count(*) as n from postcodes group by ward, area order by ward, area`,
    );
    const wardAreas: Record<string, string> = {};
    for (const { ward, area, n } of wardAreaRows) wardAreas[ward] = `${wardAreas[ward] === undefined ? "" : `${wardAreas[ward]},`}${area}=${n}`;

    const all = await db.runAndReadAll(`select area, postcode, ward, lat, long from postcodes order by area, postcode`);
    const byArea = new Map<string, string[]>();
    for (const raw of all.getRows()) {
      const [area, ...fields] = z.tuple([z.string(), ...Row.def.items]).parse(raw);
      (byArea.get(area) ?? byArea.set(area, []).get(area)!).push(fields.join(","));
    }

    await mkdir(outDir, { recursive: true });
    for (const old of await readdir(outDir)) if (old.endsWith(".csv.br")) await rm(join(outDir, old));
    const areas: Record<string, { rows: number; bytes: number; sha256: string }> = {};
    for (const [area, lines] of byArea) {
      const packed = brotli(`${lines.join("\n")}\n`);
      await writeFile(join(outDir, `${area}.csv.br`), packed);
      areas[area] = { rows: lines.length, bytes: packed.length, sha256: createHash("sha256").update(packed).digest("hex") };
    }

    const manifest = {
      vintage: YearMonthCodec.encode(Temporal.PlainYearMonth.from({ year: release.year, month: release.month })),
      source: release.service,
      attribution: postcodeAttribution(release.year),
      format: FORMAT,
      rows,
      unknownWardPostcodes,
      nations: Object.fromEntries(Object.entries(NATION_NAMES)),
      regions: Object.fromEntries(Object.entries(REGION_NAMES).filter(([code]) => usedRegions.has(code))),
      authorities,
      wardAreas,
      areas,
    };
    await writeFile(join(outDir, "manifest.json"), toFile(manifest, 2));
    return { rows, areas: byArea.size, unknownWardPostcodes };
  });
}

/** Build `data/postcodes/` from the cached NSPL. Offline. */
export async function buildPostcodes(): Promise<Cached> {
  const cache = await fetchNspl(OFFLINE);
  const known = new Map(loadWards().wards.map((ward) => [ward.code, ward.lad]));
  const stats = await writePostcodes(NSPL_CSV, POSTCODES_DIR, cache.meta, known);
  console.log(`postcodes: ${stats.rows} rows in ${stats.areas} areas; ${stats.unknownWardPostcodes} in wards missing from the boundaries`);
  return { path: POSTCODES_DIR, meta: cache.meta, fetched: true };
}
