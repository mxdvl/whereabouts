/**
 * The `census` step: Census 2021 counts per Output Area (Nomis) summed to
 * Dec 2026 wards, local authority districts, nations and England and Wales
 * with the ONS best-fit lookup OA21_WD26_LAD26_EW_LU. One method everywhere:
 * every level is a sum of the same OA rows, nothing is read from Nomis at
 * ward or authority level (Nomis wards are the 2022 wards, 30% of ours missing).
 *
 * Writes `data/indicators/census-2021.json` (counts) and upserts the dataset
 * record in `data/datasets.json`. Every guard must hold or nothing is written.
 *
 * The one-off real run, which downloads about 1,200 files (see {@link plan}):
 *
 *     mise run data -- census --fetch
 *
 * Without `--fetch` it reads only the cache and says what is missing.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { boundaryAttribution } from "./attribution.ts";
import { type Cached, type FetchPolicy } from "./cache.ts";
import { CENSUS_COLUMNS, CENSUS_FIELDS, CENSUS_INDICATORS, FIELD_OF, CENSUS_PARTS, CENSUS_TABLES, type CensusTable } from "./census-tables.ts";
import { fetchCensus, fetchLookup, LOOKUP, LOOKUP_CSV, plan } from "./census-fetch.ts";
import { count, query, sqlIdentifier, sqlString, withDuckDB } from "./duckdb.ts";
import { toFile } from "./json.ts";
import { DATA_DIR } from "./paths.ts";
import { Dataset, encodeDataset, Registry } from "../src/datasets.ts";
import { loadWards } from "../src/node.ts";

export const DATASET_ID = "census-2021";

/**
 * The small-number rule: a ratio whose denominator is under 100 is flagged
 * `smallNumbers`, and percentages are shown as whole numbers.
 *
 * Why. Census 2021 is protected by targeted record swapping and a cell-key
 * method that adds random noise to cell counts, and ONS says small counts
 * "were more likely to have been perturbed than large counts". So the smaller
 * the count, the larger the share of it that may be noise: on a denominator of
 * 100 a shift of just three people is three percentage points, and the same
 * shift on 20 people is fifteen. Whole percentages avoid claiming a precision
 * the noise does not allow.
 *
 * Where 100 comes from. ONS gives NO numeric threshold for "small", so 100 and
 * 0 decimals are OUR OWN conservative choice (confirmed by the human), not an
 * ONS rule. Our sums add up to dozens of Output Areas, whose noise is
 * independent, so ward and authority totals are noisier in absolute terms than
 * one ONS table but not in relative terms; we did not try to model that.
 *
 * What it means for a reader. Under 100 (typically a tiny ward, or a
 * denominator such as households in a ward of one or two Output Areas) a percentage is shown with a "small numbers"
 * warning and should not be ranked or compared closely. At 100 or more it is
 * shown, but a one-point difference between two areas is still within noise.
 * Counts themselves are always shown as stored. Both numbers live in the
 * registry so every consumer (tools, pages, maps) applies the same rule;
 * change them here, not in a consumer.
 */
export const SMALL_NUMBERS = { denominatorBelow: 100, percentDecimals: 0 } as const;

/** Shown with every Census 2021 number (registry record, then tools and pages). Keep in step with GLOSSARY.md and NOTICE.md. */
export const CENSUS_CAVEATS: readonly string[] = [
  `Small numbers: ratios with a denominator under ${SMALL_NUMBERS.denominatorBelow} are flagged and percentages are shown as whole numbers. Census 2021 uses record swapping and cell-key noise, and small counts are the most affected. ONS gives no numeric threshold; ${SMALL_NUMBERS.denominatorBelow} is our own conservative choice.`,
  "Ward and authority values are sums of 2021 Output Areas assigned by a best fit lookup to the Dec 2026 wards (May 2026 authorities), so they approximate the ward or authority on census day and can differ from published figures by a few counts (Hackney Wick: 12,310 against 12,306 published for the 2022 ward).",
  "Differences of a percentage point or two between areas are within noise; do not rank on them. Totals differ slightly between tables for the same area.",
  "Wards with no Output Area in the lookup (15 in the City of London, St Agnes in the Isles of Scilly) have no data, not zero. Use the authority.",
  "The City of London (about 8,600 residents in 25 wards) and the Isles of Scilly (about 2,000 in 5 wards) have wards of a few hundred people or fewer, built from one to a few Output Areas: read those wards, and any ward under 1,000 residents, with caution.",
];

/** Nation codes: wards starting with E and W, and England and Wales together. */
const ENGLAND = "E92000001";
const WALES = "W92000004";
const ENGLAND_AND_WALES = "K04000001";

/**
 * Published figures to compare our OA sums with. Hackney Wick (E05009374):
 * the 2022 ward value for TS001 is 12,306 and our 40 OAs sum to 12,310. The
 * published figure is for the 2022 ward and a different disclosure-control
 * draw, so exact equality is not expected (observed gaps 0.03% to 0.18%).
 */
export const PUBLISHED_CHECKS: readonly Readonly<{ code: string; column: string; published: number; tolerance: number }>[] = [
  { code: "E05009374", column: "residents", published: 12_306, tolerance: 0.005 },
];

/** Parts versus total: noise is a few counts per OA cell, so allow 2% plus 30 counts. */
export const PARTS_TOLERANCE = { relative: 0.02, absolute: 30 } as const;
/** The 16 wards with no OA (15 City of London, one Isles of Scilly) are expected; far more means a wrong lookup. */
export const MAX_NO_DATA_WARD_SHARE = 0.01;

export type CensusInput = Readonly<{
  lookupCsv: string;
  files: readonly Readonly<{ table: CensusTable; path: string }>[];
  /** Every ward of the boundary vintage, in the order the file will use. */
  knownWards: readonly string[];
  /** Where `indicators/` and `datasets.json` go. */
  dataDir: string;
  lookup: Readonly<{ year: number; month: number }>;
  fetchedAt: Temporal.Instant;
  checks?: typeof PUBLISHED_CHECKS;
  /** Share of wards allowed to have no OA. Defaults to {@link MAX_NO_DATA_WARD_SHARE}. */
  maxNoDataWardShare?: number;
}>;

export type CensusStats = Readonly<{ areas: number; oas: number; noData: readonly string[]; file: string }>;

const LOOKUP_COLUMNS = { oa: /^oa21cd$/, ward: /^wd\d\dcd$/, lad: /^lad\d\dcd$/ } as const;

export function resolveLookupColumns(names: readonly string[]): Record<keyof typeof LOOKUP_COLUMNS, string> {
  const find = (key: keyof typeof LOOKUP_COLUMNS) => {
    const matches = names.filter((name) => LOOKUP_COLUMNS[key].test(name.toLowerCase()));
    if (matches.length !== 1) throw new Error(`Expected one ${key} column in the lookup, found [${matches}]`);
    return matches[0]!;
  };
  return { oa: find("oa"), ward: find("ward"), lad: find("lad") };
}

/** `wd26cd` -> `WD26`, `lad26cd` -> `LAD26`. */
const geographyOf = (column: string) => column.replace(/cd$/i, "").toUpperCase();

const sum = (column: string) => `sum(${sqlIdentifier(column)})::bigint as ${sqlIdentifier(column)}`;

const Row = z.record(z.string(), z.coerce.string());

/** One aggregated row: DuckDB gives BIGINT as text, so parse each cell as a whole number. */
function toCounts(row: z.infer<typeof Row>): readonly [string, Readonly<Record<string, number>>] {
  const counts = Object.fromEntries(CENSUS_COLUMNS.map((c) => [c, Number(row[c])]));
  return [row["code"]!, counts];
}

function partsFailures(code: string, row: Readonly<Record<string, number>>): readonly string[] {
  const failures: string[] = [];
  for (const { total, parts, exact } of CENSUS_PARTS) {
    const whole = row[total]!;
    const parted = parts.reduce((s, p) => s + row[p]!, 0);
    const slack = PARTS_TOLERANCE.absolute + PARTS_TOLERANCE.relative * whole;
    if (parted > whole + slack) failures.push(`${code}: ${parts.join("+")} = ${parted} exceeds ${total} = ${whole}`);
    if (exact && parted < whole - slack) failures.push(`${code}: ${parts.join("+")} = ${parted} is far below ${total} = ${whole}`);
  }
  return failures;
}

/** Aggregate and check. Pure computation: returns the nested store without writing anything. */
export async function aggregateCensus(input: CensusInput) {
  return withDuckDB(async (db) => {
    const source = `read_csv(${sqlString(input.lookupCsv)}, all_varchar=true)`;
    const described = await query(db, z.object({ column_name: z.string() }), `describe select * from ${source}`);
    const col = resolveLookupColumns(described.map((d) => d.column_name));
    await db.run(`create table lookup as select ${sqlIdentifier(col.oa)} as oa, ${sqlIdentifier(col.ward)} as ward, ${sqlIdentifier(col.lad)} as lad from ${source}`);

    const failures: string[] = [];
    const check = async (name: string, sql: string) => {
      const n = await count(db, sql);
      if (n > 0) failures.push(`${n} ${name}`);
    };
    await check("duplicate OAs in the lookup", `select count(*) - count(distinct oa) as n from lookup`);
    await check("badly shaped OA codes", `select count(*) as n from lookup where oa is null or not regexp_matches(oa, '^[EW]00[0-9]{6}$')`);
    await check("badly shaped ward codes", `select count(*) as n from lookup where ward is null or not regexp_matches(ward, '^[EW]05[0-9]{6}$')`);
    await check("badly shaped authority codes", `select count(*) as n from lookup where lad is null or not regexp_matches(lad, '^[EW]0[6-9][0-9]{6}$')`);
    const known = new Set(input.knownWards);
    const lookupWards = await query(db, z.object({ ward: z.string() }), `select distinct ward from lookup`);
    const unknown = lookupWards.filter((w) => !known.has(w.ward));
    if (unknown.length > 0) failures.push(`${unknown.length} lookup wards are not in the boundaries (${unknown.slice(0, 3).map((w) => w.ward)})`);
    if (failures.length > 0) throw new Error(`Census checks failed: ${failures.join("; ")}`);

    const oas = await count(db, `select count(*) as n from lookup`);

    await db.run(`create table counts (tbl varchar, oa varchar, cat varchar, n varchar)`);
    for (const table of CENSUS_TABLES) {
      const paths = input.files.filter((f) => f.table.table === table.table).map((f) => sqlString(f.path));
      if (paths.length === 0) throw new Error(`No ${table.table} files`);
      await db.run(`insert into counts select ${sqlString(table.table)}, "GEOGRAPHY_CODE", ${sqlIdentifier(table.dimension)}, "OBS_VALUE"
        from read_csv([${paths.join(", ")}], header=true, all_varchar=true)`);
    }
    await db.run(`create table cells (tbl varchar, cat varchar, col varchar)`);
    for (const table of CENSUS_TABLES) {
      for (const cell of table.cells) await db.run(`insert into cells values (${sqlString(table.table)}, ${sqlString(cell.code)}, ${sqlString(cell.column)})`);
    }
    await check("counts that are not whole numbers or are negative", `select count(*) as n from counts where n is null or not regexp_matches(n, '^[0-9]+$')`);
    await check("duplicate counts", `select count(*) - count(distinct (tbl, oa, cat)) as n from counts`);
    await check("counts for unexpected categories", `select count(*) as n from counts c left join cells x using (tbl, cat) where x.col is null`);
    await check("counts for OAs not in the lookup", `select count(*) as n from counts c left join lookup l using (oa) where l.ward is null`);
    const expected = oas * CENSUS_COLUMNS.length;
    const actual = await count(db, `select count(*) as n from counts`);
    if (actual !== expected) failures.push(`${actual} counts, expected ${expected} (${oas} OAs x ${CENSUS_COLUMNS.length} cells)`);
    if (failures.length > 0) throw new Error(`Census checks failed: ${failures.join("; ")}`);

    const wide = CENSUS_COLUMNS.map((c) => `sum(case when x.col = ${sqlString(c)} then c.n::bigint end) as ${sqlIdentifier(c)}`).join(", ");
    await db.run(`create table oa_values as select c.oa, ${wide} from counts c join cells x using (tbl, cat) group by c.oa`);
    await check("OAs missing a cell", `select count(*) as n from oa_values where ${CENSUS_COLUMNS.map((c) => `${sqlIdentifier(c)} is null`).join(" or ")}`);
    if (failures.length > 0) throw new Error(`Census checks failed: ${failures.join("; ")}`);

    const sums = CENSUS_COLUMNS.map(sum).join(", ");
    const from = `from lookup l join oa_values v on v.oa = l.oa`;
    const rows = await query(
      db,
      Row,
      `select l.ward as code, ${sums} ${from} group by l.ward
       union all select l.lad, ${sums} ${from} group by l.lad
       union all select case left(l.ward, 1) when 'E' then ${sqlString(ENGLAND)} else ${sqlString(WALES)} end, ${sums} ${from} group by 1
       union all select ${sqlString(ENGLAND_AND_WALES)}, ${sums} ${from}`,
    );
    const byCode = new Map(rows.map(toCounts));

    const lads = (await query(db, z.object({ lad: z.string() }), `select distinct lad from lookup order by lad`)).map((l) => l.lad);
    const codes = [...input.knownWards, ...lads, ENGLAND, WALES, ENGLAND_AND_WALES];
    if (new Set(codes).size !== codes.length) throw new Error("Census checks failed: an area code appears twice (ward, authority or nation)");

    for (const [code, row] of byCode) failures.push(...partsFailures(code, row));

    const noData = codes.filter((code) => !byCode.has(code));
    const noDataWards = noData.filter((code) => known.has(code));
    if (noDataWards.length > (input.maxNoDataWardShare ?? MAX_NO_DATA_WARD_SHARE) * input.knownWards.length) {
      failures.push(`${noDataWards.length} of ${input.knownWards.length} wards have no OAs in the lookup`);
    }
    for (const { code, column, published, tolerance } of input.checks ?? PUBLISHED_CHECKS) {
      const value = byCode.get(code)?.[column];
      if (value === undefined) {
        if (known.has(code)) failures.push(`${code} has no ${column} to compare with the published ${published}`);
        continue;
      }
      const gap = Math.abs(value - published) / published;
      if (gap > tolerance) failures.push(`${code} ${column}: OA sum ${value} differs from published ${published} by ${(100 * gap).toFixed(2)}% (limit ${100 * tolerance}%)`);
    }
    if (failures.length > 0) throw new Error(`Census checks failed: ${failures.join("; ")}`);

    // Nested per area, one topic per line; areas with no data are absent.
    const areas: Record<string, Record<string, Record<string, number>>> = {};
    for (const code of codes) {
      const row = byCode.get(code);
      if (!row) continue;
      const area: Record<string, Record<string, number>> = {};
      for (const column of CENSUS_COLUMNS) {
        const [topic, name] = FIELD_OF.get(column)!.split(".") as [string, string];
        (area[topic] ??= {})[name] = row[column]!;
      }
      areas[code] = area;
    }
    return { store: { dataset: DATASET_ID, areas }, areaCount: Object.keys(areas).length, noData, oas, geographies: { ward: geographyOf(col.ward), lad: geographyOf(col.lad) } };
  });
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/** Write the file at `path` only once it is complete. */
async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  try {
    await writeFile(partial, text);
    await rename(partial, path);
  } finally {
    await rm(partial, { force: true });
  }
}

/** Aggregate, check, then write the counts and the registry record. */
export async function writeCensus(input: CensusInput): Promise<CensusStats> {
  const { store, areaCount, noData, oas, geographies } = await aggregateCensus(input);
  const file = `indicators/${DATASET_ID}.json`;
  const text = toFile(store, 3);

  const record = Dataset.parse({
    id: DATASET_ID,
    title: "Census 2021",
    publisher: "Office for National Statistics",
    source: {
      url: "https://www.nomisweb.co.uk/sources/census_2021_ts",
      tables: CENSUS_TABLES.map((t) => ({ table: t.table, id: t.id, title: t.title })),
    },
    sourceGeography: "OA21",
    outputGeography: geographies.ward,
    aggregatedTo: [geographies.lad, "CTRY", "EW"],
    vintage: "2021-03-21",
    method: `oa21-sum-to-${geographies.ward.toLowerCase()}`,
    lookup: { id: LOOKUP.service, url: LOOKUP.itemUrl },
    lookupVintage: Temporal.PlainYearMonth.from({ year: input.lookup.year, month: input.lookup.month }).toString(),
    fetchedAt: input.fetchedAt.toString(),
    licence: { name: "Open Government Licence v3.0", url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" },
    attribution: boundaryAttribution(input.lookup.year),
    smallNumbers: SMALL_NUMBERS,
    caveats: CENSUS_CAVEATS,
    data: { file, areas: areaCount, fields: CENSUS_FIELDS, noData, sha256: sha256(text) },
    indicators: CENSUS_INDICATORS,
  });

  const registryPath = join(input.dataDir, "datasets.json");
  const existing = await readFile(registryPath, "utf8").then(
    (t) => Registry.parse(JSON.parse(t)).datasets,
    () => [],
  );
  const datasets = [...existing.filter((d) => d.id !== record.id), record].toSorted((a, b) => a.id.localeCompare(b.id));

  await writeAtomic(join(input.dataDir, file), text);
  await writeAtomic(registryPath, `${JSON.stringify({ datasets: datasets.map(encodeDataset) }, null, 2)}\n`);
  return { areas: areaCount, oas, noData, file };
}

/** The OA codes of the cached lookup, to plan batches from. */
async function lookupOas(path: string): Promise<readonly string[]> {
  return withDuckDB(async (db) => {
    const source = `read_csv(${sqlString(path)}, all_varchar=true)`;
    const described = await query(db, z.object({ column_name: z.string() }), `describe select * from ${source}`);
    const { oa } = resolveLookupColumns(described.map((d) => d.column_name));
    const rows = await query(db, z.object({ oa: z.string() }), `select ${sqlIdentifier(oa)} as oa from ${source} order by 1`);
    return rows.map((r) => r.oa);
  });
}

/** `mise run data -- census [--fetch]`: fetch what the policy allows, then build. */
export async function buildCensus(policy: FetchPolicy): Promise<Cached> {
  const lookup = await fetchLookup(policy);
  const oas = await lookupOas(LOOKUP_CSV);
  const { batches, requests, rows } = plan(oas.length);
  console.log(`census: ${oas.length} OAs, ${batches} batches per table, ${requests} Nomis requests, ${rows} rows`);
  const files = await fetchCensus(policy, oas);

  const fetchedAt = [lookup, ...files.map((f) => f.cached)]
    .map((c) => c.meta.fetchedAt)
    .reduce((a, b) => (Temporal.Instant.compare(a, b) >= 0 ? a : b));
  const stats = await writeCensus({
    lookupCsv: LOOKUP_CSV,
    files: files.map((f) => ({ table: f.table, path: f.cached.path })),
    knownWards: loadWards().wards.map((ward) => ward.code),
    dataDir: DATA_DIR,
    lookup: lookup.meta,
    fetchedAt,
  });
  console.log(`census: ${stats.areas} areas, ${stats.noData.length} with no data (${stats.noData.join(", ")})`);
  const path = join(DATA_DIR, stats.file);
  const { size } = await stat(path);
  return { path, meta: { ...lookup.meta, fetchedAt, bytes: size }, fetched: files.some((f) => f.cached.fetched) };
}
