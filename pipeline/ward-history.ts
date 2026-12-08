import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import { WardCode } from "../src/codes.ts";
import { ADMINISTRATIVE, filesOf } from "../src/data-files.ts";
import { formatVintage, GeographyVintage } from "../src/vintage.ts";
import { compactRanges, expandRanges, type WardHistory, wardHistoryFrom, WardHistoryFile } from "../src/ward-history.ts";
import { describeLayer, getJSON, layerURL, type Retry } from "./arcgis.ts";
import { boundaryAttribution } from "./attribution.ts";
import { type Cached, cached, type FetchPolicy, type Provenance, readMeta } from "./cache.ts";
import { toFile } from "./json.ts";
import { CACHE_DIR, DATA_DIR } from "./paths.ts";

/**
 * The ward lifecycle: which ward codes exist in which vintage, from ONS's small
 * Names and Codes (`NC`) layers (no geometry), and the boundary (`BFC`) layers
 * for the vintages that have no NC layer (only their code and name columns are read).
 * Never compare ward codes across vintages without this table; see GLOSSARY.md "Vintage".
 */

export type WardLayer = Readonly<{ vintage: string; service: string }>;

/** One layer per vintage in `WARD_VINTAGES`. Names are exact; a renamed service fails loudly. */
export const WARD_LAYERS: readonly WardLayer[] = [
  { vintage: "2022-12", service: "WD_DEC_2022_UK_NC" },
  { vintage: "2023-05", service: "WD_MAY_2023_UK_BFC" },
  { vintage: "2023-12", service: "WD_DEC_2023_UK_NC" },
  { vintage: "2024-05", service: "WD_MAY_2024_UK_NC" },
  { vintage: "2024-12", service: "WD_DEC_2024_UK_NC" },
  { vintage: "2025-05", service: "WD_MAY_2025_UK_NC" },
  { vintage: "2025-12", service: "WD_DEC_2025_UK_BFC" },
  { vintage: "2026-05", service: "WD_MAY_2026_UK_NC" },
  { vintage: "2026-12", service: "WD_DEC_2026_UK_BFC" },
];

export const WARD_HISTORY_FILE = join(DATA_DIR, "geography", "ward-history.json");
const cachePath = (layer: WardLayer) => join(CACHE_DIR, "ward-history", `${layer.service}.json`);

/** What the research (issue 33) found for 2022-12 to 2026-12, England and Wales. A fixture to compare with, never a live assertion. */
export const KNOWN_2022_TO_2026 = {
  kept: 5364,
  renamed: 4,
  retired: 2301,
  new: 2232,
  /** Retired codes with a unique 1:1 name match among the new ones (heuristic). */
  recodedCandidates: 1072,
} as const;

// ------------------------------------------------------------ fetching

const Row = z.object({ code: WardCode, name: z.string().min(1) }).readonly();
export type Row = z.infer<typeof Row>;
const CachedRows = z.object({ rows: z.array(Row).readonly() }).readonly();

const Attributes = z.object({ features: z.array(z.object({ attributes: z.record(z.string(), z.unknown()) })) });
const Count = z.object({ count: z.number() });

function field(names: readonly string[], pattern: RegExp): string {
  const matches = names.filter((name) => pattern.test(name));
  if (matches.length !== 1) throw new Error(`Expected one field matching ${pattern}, found [${matches}]`);
  return matches[0]!;
}

/**
 * England and Wales code and name for one layer: one count query plus pages of
 * attributes only (`returnGeometry=false`). Throws if the count differs from what arrived.
 */
export async function fetchRows(layer: string, retry?: Retry): Promise<readonly Row[]> {
  const { maxRecordCount, fields } = await describeLayer(layer, retry);
  const names = fields.map((f) => f.name);
  const oid = fields.find((f) => f.type === "esriFieldTypeOID")?.name;
  if (!oid) throw new Error(`No object id field on ${layer}`);
  const code = field(names, /^WD\d\dCD$/i);
  const name = field(names, /^WD\d\dNM$/i);
  const where = `${code} LIKE 'E05%' OR ${code} LIKE 'W05%'`;

  const url = (params: Record<string, string>) => {
    const target = new URL(`${layer}/query`);
    target.search = new URLSearchParams({ where, f: "json", ...params }).toString();
    return target;
  };
  const { count } = await getJSON(url({ returnCountOnly: "true" }), Count, retry);
  const size = Math.min(maxRecordCount, 2000);
  const rows: Row[] = [];
  for (let offset = 0; offset < count; offset += size) {
    const page = await getJSON(
      url({
        outFields: `${code},${name}`,
        returnGeometry: "false",
        orderByFields: oid,
        resultOffset: String(offset),
        resultRecordCount: String(size),
      }),
      Attributes,
      retry,
    );
    for (const { attributes } of page.features) {
      rows.push(Row.parse({ code: attributes[code], name: attributes[name] }));
    }
  }
  if (rows.length !== count) throw new Error(`Expected ${count} rows from ${layer} but received ${rows.length}`);
  return rows;
}

const sorted = (rows: readonly Row[]) => rows.toSorted((a, b) => a.code.localeCompare(b.code) || a.name.localeCompare(b.name));

/** Cache one vintage's code list under `data/cache/ward-history/`. Follows the fetch policy. */
export function fetchVintage(layer: WardLayer, policy: FetchPolicy, retry?: Retry): Promise<Cached> {
  const [year, month] = layer.vintage.split("-").map(Number) as [number, number];
  return cached(cachePath(layer), policy, async (partial) => {
    const url = layerURL(layer.service);
    const rows = sorted(await fetchRows(url, retry));
    await writeFile(partial, `${JSON.stringify({ rows })}\n`);
    return { source: url, service: layer.service, year, month, records: rows.length } satisfies Provenance;
  });
}

export type VintageRows = Readonly<{ vintage: GeographyVintage; rows: readonly Row[] }>;

async function readVintage(layer: WardLayer): Promise<VintageRows> {
  const parsed = CachedRows.parse(JSON.parse(await readFile(cachePath(layer), "utf8")));
  return { vintage: GeographyVintage.decode(layer.vintage), rows: parsed.rows };
}

// ------------------------------------------------------------ building

/** The shape written to disk: see `WardHistoryFile` in `src/ward-history.ts` for what each field means. */
type RawEntry = {
  names?: string | string[];
  first?: number;
  last?: number;
  missing?: number[];
  class?: "renamed" | "recoded";
  successor?: string;
  nomis?: false;
};

export type RawWardHistory = {
  attribution: readonly string[];
  vintages: string[];
  from: string;
  to: string;
  stable: string[];
  nomis?: { vintage: string; source: string; checked: string };
  wards: Record<string, RawEntry>;
};

/**
 * Nomis's 2022 ward list (type 153 of dataset NM_2021_1) compared once with ONS's
 * 2022 list, committed in `data/geography/nomis-wards-2022.json` so this step stays offline.
 */
export const NomisWards = z
  .object({
    vintage: z.string(),
    source: z.string(),
    checked: z.string(),
    /** Codes in the ONS 2022 wards that Nomis does not serve as wards. */
    notServed: z.array(WardCode).readonly(),
  })
  .readonly();
export type NomisWards = z.infer<typeof NomisWards>;

export const NOMIS_WARDS_FILE = join(DATA_DIR, "geography", "nomis-wards-2022.json");

/** Things that must hold; throws listing every failure. `latestCodes` are the codes in `data/england-wales.topo.json`. */
export function checkVintages(inputs: readonly VintageRows[], latestCodes: Iterable<string>): void {
  const problems: string[] = [];
  const keys = inputs.map((i) => formatVintage(i.vintage));
  if (inputs.length === 0) problems.push("no vintages");
  inputs.slice(1).forEach((input, i) => {
    if (Temporal.PlainYearMonth.compare(inputs[i]!.vintage, input.vintage) >= 0) problems.push(`vintages are not ascending at ${keys[i + 1]}`);
  });
  for (const input of inputs) {
    if (input.rows.length === 0) problems.push(`${formatVintage(input.vintage)} has no wards`);
  }
  const latest = inputs.at(-1);
  if (latest !== undefined) {
    const present = new Set(latest.rows.map((r) => r.code));
    const missing = [...latestCodes].filter((code) => !present.has(code as WardCode));
    if (missing.length > 0) {
      problems.push(`${missing.length} codes in data/england-wales.topo.json are not in ${formatVintage(latest.vintage)}: ${missing.slice(0, 5)}`);
    }
  }
  if (problems.length > 0) throw new Error(`Ward history failed checks:\n- ${problems.join("\n- ")}`);
}

const nameKey = (names: ReadonlySet<string>) => [...names].toSorted().join("\u0000");
const only = (names: ReadonlySet<string>) => [...names].toSorted()[0]!;

/**
 * Build the file's content. A ward present in every vintage under one name is
 * `stable` (a range list, no entry). Every other ward gets an entry with its
 * names (left out when it is in `to` and never changed name), first and last
 * vintage as indexes (left out at the ends), and a class comparing the first
 * vintage (`from`) with the last (`to`): renamed, or recoded (retired, and its
 * name in `from` belongs to exactly one retired and one new code with that name in `to`: a
 * heuristic, always inferred, to be confirmed through Output Area overlap).
 * `new` and `retired` follow from first and last. Deterministic.
 */
export function buildWardHistory(inputs: readonly VintageRows[], latestCodes: Iterable<string>, nomis?: NomisWards): RawWardHistory {
  checkVintages(inputs, latestCodes);
  const keys = inputs.map((i) => formatVintage(i.vintage));
  const from = keys[0]!;
  const to = keys.at(-1)!;

  type Seen = { names: string[]; present: Set<number>; at: Map<number, Set<string>> };
  const seen = new Map<string, Seen>();
  inputs.forEach((input, index) => {
    for (const { code, name } of input.rows) {
      const entry = seen.get(code) ?? { names: [], present: new Set<number>(), at: new Map<number, Set<string>>() };
      if (!entry.names.includes(name)) entry.names.push(name);
      entry.present.add(index);
      entry.at.set(index, (entry.at.get(index) ?? new Set<string>()).add(name));
      seen.set(code, entry);
    }
  });

  const namesAt = (code: string, index: number): ReadonlySet<string> => seen.get(code)!.at.get(index) ?? new Set();
  const lastIndex = inputs.length - 1;
  const inFrom = (code: string) => seen.get(code)!.present.has(0);
  const inTo = (code: string) => seen.get(code)!.present.has(lastIndex);

  const retired = [...seen.keys()].filter((code) => inFrom(code) && !inTo(code));
  const added = [...seen.keys()].filter((code) => !inFrom(code) && inTo(code));
  // Names as they were at the two ends: a code retired from `from`, a code new in `to`.
  const retiredByName = Map.groupBy(retired, (code) => only(namesAt(code, 0)));
  const addedByName = Map.groupBy(added, (code) => only(namesAt(code, lastIndex)));
  const vintageIndex = nomis === undefined ? -1 : keys.indexOf(nomis.vintage);
  if (nomis !== undefined && vintageIndex < 0) throw new Error(`Nomis ward list is for ${nomis.vintage}, which is not an ingested vintage`);
  const notServed = new Set<string>(nomis?.notServed ?? []);
  const unknown = [...notServed].filter((code) => !seen.get(code)?.present.has(vintageIndex));
  if (unknown.length > 0) throw new Error(`Nomis exceptions not in ${nomis!.vintage}: ${unknown.slice(0, 5)}`);

  const stable: string[] = [];
  const wards: Record<string, RawEntry> = {};
  for (const code of [...seen.keys()].toSorted()) {
    const { names, present } = seen.get(code)!;
    const indices = [...present].toSorted((a, b) => a - b);
    const firstIndex = indices[0]!;
    const lastPresent = indices.at(-1)!;
    const missing = Array.from({ length: lastPresent - firstIndex + 1 }, (_, i) => firstIndex + i).filter((i) => !present.has(i));

    const entry: RawEntry = {};
    if (!(inTo(code) && names.length === 1)) entry.names = names.length === 1 ? names[0]! : names;
    if (firstIndex !== 0) entry.first = firstIndex;
    if (lastPresent !== lastIndex) entry.last = lastPresent;
    if (missing.length > 0) entry.missing = missing;
    if (notServed.has(code)) entry.nomis = false;

    if (inFrom(code) && inTo(code)) {
      if (nameKey(namesAt(code, 0)) !== nameKey(namesAt(code, lastIndex))) entry.class = "renamed";
    } else if (inFrom(code)) {
      const name = only(namesAt(code, 0));
      const successors = addedByName.get(name) ?? [];
      if (successors.length === 1 && retiredByName.get(name)?.length === 1) {
        entry.class = "recoded";
        entry.successor = successors[0]!;
      }
    }
    if (Object.keys(entry).length === 0) stable.push(code);
    else wards[code] = entry;
  }

  const attribution = [
    ...boundaryAttribution(inputs.at(-1)!.vintage.year),
    "Ward codes and names: ONS Names and Codes listings, one per vintage.",
  ];
  return {
    attribution,
    vintages: keys,
    from,
    to,
    stable: compactRanges(stable),
    ...(nomis === undefined ? {} : { nomis: { vintage: nomis.vintage, source: nomis.source, checked: nomis.checked } }),
    wards,
  };
}

/** Counts for the classification over the codes in `from` or `to`, to set beside {@link KNOWN_2022_TO_2026}. */
export function summarise(history: RawWardHistory) {
  const counts = { kept: expandRanges(history.stable).length, renamed: 0, retired: 0, new: 0, recodedCandidates: 0 };
  for (const entry of Object.values(history.wards)) {
    if (entry.first !== undefined && entry.last !== undefined) continue; // came and went between the ends
    const atFrom = entry.first === undefined;
    const atTo = entry.last === undefined;
    if (atFrom && atTo) counts.kept++;
    if (entry.class === "renamed") counts.renamed++;
    if (entry.class === "recoded") counts.recodedCandidates++;
    if (atFrom && !atTo) counts.retired++;
    if (!atFrom && atTo) counts.new++;
  }
  return counts;
}

// -------------------------------------------------------------- the step

/** Codes in the built `data/england-wales.topo.json`. */
export async function topologyWardCodes(path = join(DATA_DIR, filesOf(ADMINISTRATIVE).topology)): Promise<readonly string[]> {
  const topology = z
    .object({
      objects: z.object({
        wards: z.object({ geometries: z.array(z.object({ properties: z.object({ code: z.string() }) })) }),
      }),
    })
    .parse(JSON.parse(await readFile(path, "utf8")));
  return topology.objects.wards.geometries.map((g) => g.properties.code);
}

/**
 * Step `ward-history`: fetch the nine code lists that are missing (policy permitting),
 * then write `data/geography/ward-history.json`. With nothing cached and no `--fetch` it fails and says so.
 */
export async function buildWardHistoryFile(policy: FetchPolicy, retry?: Retry): Promise<Cached> {
  for (const layer of WARD_LAYERS) await fetchVintage(layer, policy, retry);
  const inputs = await Promise.all(WARD_LAYERS.map(readVintage));
  const nomis = NomisWards.parse(JSON.parse(await readFile(NOMIS_WARDS_FILE, "utf8")));
  const history = buildWardHistory(inputs, await topologyWardCodes(), nomis);

  const counts = summarise(history);
  console.log(`ward-history ${history.from} to ${history.to}: ${JSON.stringify(counts)} (research: ${JSON.stringify(KNOWN_2022_TO_2026)})`);

  const text = toFile(history);
  WardHistoryFile.decode(JSON.parse(text)); // parse what we wrote, so a bad file never lands
  await mkdir(dirname(WARD_HISTORY_FILE), { recursive: true });
  await writeFile(WARD_HISTORY_FILE, text);
  const meta = await readMeta(cachePath(WARD_LAYERS.at(-1)!));
  return { path: WARD_HISTORY_FILE, meta: { ...meta, service: "WD Names and Codes layers, 2022-12 to 2026-12", bytes: Buffer.byteLength(text) }, fetched: true };
}

/** The `WardHistory` backed by the built file. Throws if it is missing or malformed. */
export async function loadWardHistory(path = WARD_HISTORY_FILE): Promise<WardHistory> {
  return wardHistoryFrom(WardHistoryFile.decode(JSON.parse(await readFile(path, "utf8"))));
}
