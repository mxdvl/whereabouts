/**
 * Fetching for the `census` step: the OA21 to WD26 lookup (ArcGIS Hub CSV, as
 * for NSPL) and Census 2021 counts per Output Area from Nomis, in batches.
 * Every file goes through `cached()`: nothing is fetched unless the policy says
 * so, and an existing file is never touched.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { ONS_ROOT } from "./arcgis.ts";
import { type Cached, cached, type FetchPolicy } from "./cache.ts";
import { download, hubCsvUrl } from "./download.ts";
import { CENSUS_TABLES, type CensusTable } from "./census-tables.ts";
import { CACHE_DIR } from "./paths.ts";

/**
 * The lookup is pinned, not "latest": its vintage decides the sums, so
 * changing it is a deliberate edit here. Best fit (verified, see issue 29):
 * "a best fit lookup between output areas (December 2021), electoral
 * wards/divisions and local authority districts ... as at 7th May 2026".
 */
export const LOOKUP = {
  service: "OA21_WD26_LAD26_EW_LU",
  year: 2026,
  month: 5,
  itemUrl: "https://www.arcgis.com/home/item.html?id=2f38a8a3773f4c4ca880807a9049c6b6",
} as const;

export const LOOKUP_CSV = join(CACHE_DIR, "oa21-wd26-lad26.csv");
export const CENSUS_CACHE = join(CACHE_DIR, "census");

export function fetchLookup(policy: FetchPolicy): Promise<Cached> {
  return cached(LOOKUP_CSV, policy, async (partial) => {
    const source = await hubCsvUrl(`${ONS_ROOT}/${LOOKUP.service}/FeatureServer`);
    await download(source, partial);
    return { source, service: LOOKUP.service, year: LOOKUP.year, month: LOOKUP.month };
  });
}

/**
 * OAs per Nomis request. The cell cap (25,000 per download) allows 4,166 OAs
 * at 6 cells each, but the request URL lists every OA code (10 bytes each) and
 * Nomis refuses URLs of about 20 KB ("414 Request URL Too Long"; 1,000 codes
 * worked in a probe). 800 OAs is an 8 KB URL and at most 4,800 cells.
 */
export const OAS_PER_REQUEST = 800;
/** The Nomis cell cap per download, checked for every request. */
export const NOMIS_CELL_CAP = 25_000;

export type Batch = Readonly<{ index: number; oas: readonly string[] }>;

/** Split sorted OA codes into batches of at most `size`. */
export function batches(oas: readonly string[], size = OAS_PER_REQUEST): readonly Batch[] {
  const sorted = [...oas].toSorted();
  return Array.from({ length: Math.ceil(sorted.length / size) }, (_, index) => ({
    index,
    oas: sorted.slice(index * size, (index + 1) * size),
  }));
}

const NOMIS = "https://www.nomisweb.co.uk/api/v01/dataset";

/** `date=latest` is the one 2021 Census release; `measures=20100` is the value (count). */
export function nomisUrl(table: CensusTable, oas: readonly string[]): string {
  const query = [
    "date=latest",
    "measures=20100",
    `select=geography_code,${table.dimension.toLowerCase()},obs_value`,
    `${table.dimension.toLowerCase()}=${table.cells.map((c) => c.code).join(",")}`,
    `geography=${oas.join(",")}`,
  ].join("&");
  return `${NOMIS}/${table.id}.data.csv?${query}`;
}

export const header = (table: CensusTable) => `"GEOGRAPHY_CODE","${table.dimension}","OBS_VALUE"`;

/** Where a batch of one table is cached: `census/TS037/E00000001-E00000800.csv`. */
export const batchPath = (table: CensusTable, batch: Batch) =>
  join(CENSUS_CACHE, table.table, `${batch.oas[0]}-${batch.oas.at(-1)}.csv`);

/** Check a response before it is cached: right header, exactly one row per OA and category. */
export function checkBatchCsv(table: CensusTable, batch: Batch, text: string): number {
  const cells = batch.oas.length * table.cells.length;
  if (cells > NOMIS_CELL_CAP) throw new Error(`${table.table} batch ${batch.index} asks for ${cells} cells (cap ${NOMIS_CELL_CAP})`);
  const lines = text.trimEnd().split(/\r?\n/);
  if (lines[0] !== header(table)) throw new Error(`${table.table} batch ${batch.index}: unexpected header ${lines[0]?.slice(0, 80)}`);
  if (lines.length - 1 !== cells) {
    throw new Error(`${table.table} batch ${batch.index}: expected ${cells} rows (${batch.oas.length} OAs x ${table.cells.length}), got ${lines.length - 1}`);
  }
  return cells;
}

async function getText(url: string, retries = 4, backoff = 1_000): Promise<string> {
  for (let n = 0; ; n++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url.slice(0, 120)}`);
      return await response.text();
    } catch (error) {
      if (n >= retries) throw error;
      await setTimeout(backoff * 2 ** n);
    }
  }
}

/** Pause between requests: Nomis publishes no concurrency limit, so go one at a time. */
const POLITE_MS = 200;

export function fetchBatch(table: CensusTable, batch: Batch, policy: FetchPolicy): Promise<Cached> {
  const path = batchPath(table, batch);
  return cached(path, policy, async (partial) => {
    const url = nomisUrl(table, batch.oas);
    const text = await getText(url);
    const records = checkBatchCsv(table, batch, text);
    await mkdir(join(CENSUS_CACHE, table.table), { recursive: true });
    await writeFile(partial, text);
    await setTimeout(POLITE_MS);
    return {
      source: `${NOMIS}/${table.id}.data.csv (${batch.oas.length} OAs ${batch.oas[0]}..${batch.oas.at(-1)})`,
      service: table.id,
      year: 2021,
      month: 3,
      records,
    };
  });
}

/** The batch files for every table, fetched or read from the cache per the policy. */
export async function fetchCensus(policy: FetchPolicy, oas: readonly string[]): Promise<readonly Readonly<{ table: CensusTable; cached: Cached }>[]> {
  const all: { table: CensusTable; cached: Cached }[] = [];
  const plan = batches(oas);
  for (const table of CENSUS_TABLES) {
    for (const batch of plan) {
      all.push({ table, cached: await fetchBatch(table, batch, policy) });
    }
  }
  return all;
}

/** How many requests and rows a full fetch makes, for the human to judge before running it. */
export function plan(oaCount: number): Readonly<{ batches: number; requests: number; rows: number }> {
  const perTable = Math.ceil(oaCount / OAS_PER_REQUEST);
  const cells = CENSUS_TABLES.reduce((sum, t) => sum + t.cells.length, 0);
  return { batches: perTable, requests: perTable * CENSUS_TABLES.length, rows: oaCount * cells };
}
