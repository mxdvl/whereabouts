/**
 * Universal place search: one query, every level. Pure over the {@link Geography}; no I/O.
 *
 * A query with a digit is postcode-shaped (`E9`, `BN1`, `e95`, `E9 5`): it matches the postcode
 * units, sectors, districts and areas that exist, exactly and as a prefix, and GSS codes.
 * A letters-only query (`BN`, `Hackney`) matches names at the start of a word (wards, authorities,
 * regions, nations) and, for one or two letters, postcode areas and what is under an exact area.
 * Every match at every level is returned: nothing is hidden because another level matched.
 * Only when nothing starts with the query does a substring match run, and the result says so.
 */
import { normalise } from "./wards.ts";
import { pathFor, authorities, postalCodes, placeAt, nations, regions, type Geography, type Level, type Place } from "./places.ts";

export const GROUP_LIMIT = 25;

/** How a match relates to the query: the exact thing, something that starts with it, or something that merely contains it. */
export type Rank = "exact" | "prefix" | "substring";
const RANK = { exact: 0, prefix: 1, substring: 2 } as const;

export type Item = Place & Readonly<{ rank: Rank; context?: string }>;
export type Group = Readonly<{ level: Level; label: string; total: number; items: readonly Item[] }>;
export type SearchResult = Readonly<{
  query: string;
  groups: readonly Group[];
  /** Total matches over all groups (not only the ones listed). */
  total: number;
  /** True when no name starts with the query, so these places merely contain it. */
  substring: boolean;
}>;

export const GROUP_LABEL: Readonly<Record<Level, string>> = {
  postcode: "Postcodes",
  sector: "Postcode sectors",
  district: "Postcode districts",
  area: "Postcode areas",
  ward: "Wards",
  authority: "Local authorities",
  region: "Regions",
  nation: "Nations",
};

/** Among groups whose best match is equally good: the postal hierarchy from the top, then administrative places largest first, wards last. */
const TIE_ORDER: readonly Level[] = ["area", "district", "sector", "postcode", "nation", "region", "authority", "ward"];

const mk = (level: Level, code: string, name: string, rank: Rank, context?: string): Item => ({
  level, code, name, path: pathFor(level, code), rank, ...(context === undefined ? {} : { context }),
});

const postcodesOf = (n: number): string => `${n.toLocaleString("en-GB")} ${n === 1 ? "postcode" : "postcodes"}`;

// --- names, indexed once per ward index ---

type Entry = Readonly<{ level: "ward" | "authority" | "region" | "nation"; code: string; name: string; keys: readonly string[]; context?: string }>;
const entryCache = new WeakMap<Geography["wards"], readonly Entry[]>();

function entries(geo: Geography): readonly Entry[] {
  const known = entryCache.get(geo.wards);
  if (known !== undefined) return known;
  const wardCounts = new Map<string, number>();
  for (const ward of geo.wards.wards) wardCounts.set(ward.lad, (wardCounts.get(ward.lad) ?? 0) + 1);
  const made: Entry[] = [
    ...geo.wards.wards.map((w) => ({ level: "ward" as const, code: w.code, name: w.name, keys: [w.name, w.nameCy].filter((n) => n !== undefined).map(normalise), context: w.ladName })),
    ...authorities(geo).map((a) => ({ level: "authority" as const, code: a.code, name: a.name, keys: [normalise(a.name)], context: `${wardCounts.get(a.code) ?? 0} wards` })),
    ...regions(geo).map((r) => ({ level: "region" as const, code: r.code, name: r.name, keys: [normalise(r.name)] })),
    ...nations(geo).map((n) => ({ level: "nation" as const, code: n.code, name: n.name, keys: [normalise(n.name)] })),
  ];
  entryCache.set(geo.wards, made);
  return made;
}

/** Match a normalised query against a normalised name: whole, at the start, at the start of a later word, or inside a word. */
function nameRank(key: string, q: string): Rank | undefined {
  if (key === q) return "exact";
  if (key.startsWith(q) || key.includes(` ${q}`)) return "prefix";
  return key.includes(q) ? "substring" : undefined;
}

function byName(geo: Geography, q: string): readonly Item[] {
  const found: Item[] = [];
  for (const entry of entries(geo)) {
    const ranks = entry.keys.map((k) => nameRank(k, q)).filter((r) => r !== undefined);
    const best = ranks.toSorted((a, b) => RANK[a] - RANK[b])[0];
    if (best !== undefined) found.push(mk(entry.level, entry.code, entry.name, best, entry.context));
  }
  return found;
}

// --- postcodes ---

const GSS = /^[A-Z][0-9]{8}$/;

function codesMatching(geo: Geography, text: string): readonly Item[] {
  const found: Item[] = [];
  for (const level of ["ward", "authority", "region", "nation"] as const) {
    const place = placeAt(geo, level, text);
    if (place !== undefined) found.push(mk(level, place.code, place.name, "exact"));
  }
  return found;
}

function postalMatching(geo: Geography, input: string): readonly Item[] {
  const upper = input.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").trim();
  const tokens = upper.split(/\s+/);
  const compact = tokens.join("");
  const area = /^[A-Z]+/.exec(compact)?.[0];
  if (area === undefined || area.length > 2 || !geo.postcodes.areas.includes(area)) return [];
  const { districts, sectors } = postalCodes(geo, area);
  // `E9 5` names a district and what follows it; with no space the digits may belong to either.
  const spaced = tokens.length === 2 && /[0-9]/.test(tokens[0]!) ? tokens : undefined;
  const found: Item[] = [];
  const rank = (whole: string, rest: string | undefined = undefined): Rank | undefined => {
    if (spaced === undefined) return whole === compact ? "exact" : whole.startsWith(compact) ? "prefix" : undefined;
    if (rest === undefined) return undefined;
    return rest === spaced[1] ? "exact" : rest.startsWith(spaced[1]!) ? "prefix" : undefined;
  };
  if (spaced === undefined) {
    for (const [code, n] of districts) {
      const r = rank(code);
      if (r !== undefined) found.push(mk("district", code, code, r, postcodesOf(n)));
    }
  }
  for (const [code, n] of sectors) {
    const [district, rest] = code.split(" ") as [string, string];
    if (spaced !== undefined && district !== spaced[0]) continue;
    const r = rank(code.replace(" ", ""), rest);
    if (r !== undefined) found.push(mk("sector", code, code, r, postcodesOf(n)));
  }
  for (const record of geo.postcodes.inArea(area)) {
    const [district, rest] = record.postcode.split(" ") as [string, string];
    if (spaced !== undefined && district !== spaced[0]) continue;
    const r = rank(record.postcode.replace(" ", ""), rest);
    if (r === undefined) continue;
    const ward = geo.wards.get(record.ward);
    found.push(mk("postcode", record.postcode, record.postcode, r, ward === undefined ? undefined : `${ward.name} · ${ward.ladName}`));
  }
  return found;
}

/** One or two letters: the areas that start with them, and everything under an area they name exactly. */
function areasMatching(geo: Geography, letters: string): readonly Item[] {
  const found: Item[] = [];
  for (const area of geo.postcodes.areas) {
    if (!area.startsWith(letters)) continue;
    const { districts, sectors } = postalCodes(geo, area);
    const n = [...districts.values()].reduce((a, b) => a + b, 0);
    found.push(mk("area", area, area, area === letters ? "exact" : "prefix", postcodesOf(n)));
    if (area !== letters) continue;
    for (const [code, count] of districts) found.push(mk("district", code, code, "prefix", postcodesOf(count)));
    for (const [code, count] of sectors) found.push(mk("sector", code, code, "prefix", postcodesOf(count)));
  }
  return found;
}

const natural = (a: Item, b: Item) => a.code.localeCompare(b.code, "en", { numeric: true });

function grouped(items: readonly Item[]): readonly Group[] {
  const groups = TIE_ORDER.map((level) => {
    const own = items.filter((i) => i.level === level).toSorted((a, b) => RANK[a.rank] - RANK[b.rank] || (level === "ward" ? a.name.localeCompare(b.name, "en") || natural(a, b) : natural(a, b)));
    return { level, label: GROUP_LABEL[level], total: own.length, items: own.slice(0, GROUP_LIMIT), best: own[0] === undefined ? 3 : RANK[own[0].rank] };
  });
  return groups
    .filter((g) => g.total > 0)
    .toSorted((a, b) => a.best - b.best || TIE_ORDER.indexOf(a.level) - TIE_ORDER.indexOf(b.level))
    .map(({ level, label, total, items }) => ({ level, label, total, items }));
}

/** Every place that matches, at every level. */
export function searchPlaces(geo: Geography, input: string): SearchResult {
  const query = input.trim();
  const upper = query.toUpperCase();
  let items: Item[];
  let substring = false;
  if (/[0-9]/.test(query)) {
    items = [...(GSS.test(upper) ? [] : postalMatching(geo, query)), ...codesMatching(geo, upper)];
  } else {
    const q = normalise(query);
    const letters = /^[A-Za-z]{1,2}$/.test(query) ? upper : undefined;
    const names = q === "" ? [] : byName(geo, q);
    const starts = names.filter((i) => i.rank !== "substring");
    const codes = letters === undefined ? [] : areasMatching(geo, letters);
    substring = starts.length === 0 && codes.length === 0 && names.length > 0;
    items = [...codes, ...(substring ? names : starts)];
  }
  const groups = grouped(items);
  return { query, groups, total: groups.reduce((n, g) => n + g.total, 0), substring };
}

/** The one place a search points at, when it matches exactly one. */
export const onlyMatch = (result: SearchResult): Item | undefined => (result.total === 1 ? result.groups[0]!.items[0] : undefined);
