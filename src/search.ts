/**
 * Universal place search: one query, every level. Pure over the {@link Geography}; no I/O.
 *
 * A query with a digit is postcode-shaped (`E9`, `BN1`, `e95`, `E9 5`): it matches the postcode
 * units, sectors, districts and areas that exist, exactly and as a prefix, and GSS codes.
 * A letters-only query (`BN`, `Hackney`) matches names (wards, authorities,
 * regions, nations) and, for one or two letters, postcode areas.
 * Names match in three tiers, all listed: exact, start of a word, inside a word (weakest, last).
 * A result that is a descendant of another result (same hierarchy: area > district > sector >
 * postcode, nation > region > authority > ward) is hidden: following the shown one reaches it.
 */
import { normalise } from "./wards.ts";
import { WELSH_NAMES } from "./welsh-names.ts";
import { ancestors, pathFor, PLURAL_OF, authorities, postalCodes, placeAt, nations, regions, type Geography, type Level, type Place } from "./places.ts";

export const GROUP_LIMIT = 25;
/** The most one `show=` group lists. */
export const SHOW_LIMIT = 1000;

/** How a match relates to the query: the exact thing, something that starts with it, or something that merely contains it. */
export type Rank = "exact" | "prefix" | "substring";
const RANK = { exact: 0, prefix: 1, substring: 2 } as const;

export type Item = Place & Readonly<{ rank: Rank; context?: string }>;
export type Group = Readonly<{
  level: Level;
  label: string;
  /** Matches in this group after collapsing descendants. */
  total: number;
  /** How many are listed in `items`. */
  shown: number;
  /** Where every item of a capped group is listed; absent when all are shown (or the hard cap is reached). */
  showAllPath?: string;
  items: readonly Item[];
}>;
export type SearchResult = Readonly<{
  query: string;
  groups: readonly Group[];
  /** Total matches over all groups (not only the ones listed). */
  total: number;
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
  level,
  code,
  name,
  path: pathFor(level, code),
  rank,
  ...(context === undefined ? {} : { context }),
});

const postcodesOf = (n: number): string => `${n.toLocaleString("en-GB")} ${n === 1 ? "postcode" : "postcodes"}`;

// --- names, indexed once per ward index ---

type Entry = Readonly<{ level: "ward" | "authority" | "region" | "nation"; code: string; name: string; keys: readonly string[]; context?: string }>;
const entryCache = new WeakMap<Geography["wards"], readonly Entry[]>();

/** The normalised names a place is found by: English, and Welsh where it has one (`welsh-names.ts`). */
const namesOf = ({ code, name }: Readonly<{ code: string; name: string }>): readonly string[] => [name, WELSH_NAMES[code]?.cymraeg].filter((n) => n !== undefined).map(normalise);

function entries(geo: Geography): readonly Entry[] {
  const known = entryCache.get(geo.wards);
  if (known !== undefined) return known;
  const wardCounts = new Map<string, number>();
  for (const ward of geo.wards.wards) wardCounts.set(ward.lad, (wardCounts.get(ward.lad) ?? 0) + 1);
  const made: Entry[] = [
    ...geo.wards.wards.map((w) => ({ level: "ward" as const, code: w.code, name: w.name, keys: [w.name, w.nameCy].filter((n) => n !== undefined).map(normalise), context: w.ladName })),
    ...authorities(geo).map((a) => ({ level: "authority" as const, code: a.code, name: a.name, keys: namesOf(a), context: `${wardCounts.get(a.code) ?? 0} wards` })),
    ...regions(geo).map((r) => ({ level: "region" as const, code: r.code, name: r.name, keys: namesOf(r) })),
    ...nations(geo).map((n) => ({ level: "nation" as const, code: n.code, name: n.name, keys: namesOf(n) })),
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
  const upper = input
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, " ")
    .trim();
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

/** One or two letters: the postcode areas that start with them. */
function areasMatching(geo: Geography, letters: string): readonly Item[] {
  return geo.postcodes.areas
    .filter((area) => area.startsWith(letters))
    .map((area) => {
      const n = [...postalCodes(geo, area).districts.values()].reduce((a, b) => a + b, 0);
      return mk("area", area, area, area === letters ? "exact" : "prefix", postcodesOf(n));
    });
}

const natural = (a: Item, b: Item) => a.code.localeCompare(b.code, "en", { numeric: true });
const sameName = (a: Item, b: Item) => a.name.localeCompare(b.name, "en") || natural(a, b);

const key = (p: Pick<Place, "level" | "code">) => `${p.level}:${p.code}`;

/** Drop every item with an ancestor among the items: the ancestor leads to it. Never crosses hierarchies, never drops siblings. */
function collapsed(geo: Geography, items: readonly Item[]): readonly Item[] {
  const present = new Set(items.map(key));
  return items.filter((item) => !ancestors(geo, item).some((a) => present.has(key(a))));
}

function grouped(query: string, items: readonly Item[], show: Level | undefined): readonly Group[] {
  const groups = TIE_ORDER.map((level) => {
    const own = items.filter((i) => i.level === level).toSorted((a, b) => RANK[a.rank] - RANK[b.rank] || (level === "ward" ? sameName(a, b) : natural(a, b)));
    const limit = level === show ? SHOW_LIMIT : GROUP_LIMIT;
    const listed = own.slice(0, limit);
    const showAllPath = listed.length < own.length && level !== show ? `/search?q=${encodeURIComponent(query)}&show=${PLURAL_OF[level]}` : undefined;
    return {
      level,
      label: GROUP_LABEL[level],
      total: own.length,
      shown: listed.length,
      ...(showAllPath === undefined ? {} : { showAllPath }),
      items: listed,
      best: own[0] === undefined ? 3 : RANK[own[0].rank],
    };
  });
  return groups
    .filter((g) => g.total > 0)
    .toSorted((a, b) => a.best - b.best || TIE_ORDER.indexOf(a.level) - TIE_ORDER.indexOf(b.level))
    .map((g) => ({ level: g.level, label: g.label, total: g.total, shown: g.shown, ...(g.showAllPath === undefined ? {} : { showAllPath: g.showAllPath }), items: g.items }));
}

/** Every place that matches, minus descendants of other matches. `show` lists one group in full (up to {@link SHOW_LIMIT}). */
export function searchPlaces(geo: Geography, input: string, show?: Level): SearchResult {
  const query = input.trim();
  const upper = query.toUpperCase();
  let items: Item[];
  if (/[0-9]/.test(query)) {
    items = [...(GSS.test(upper) ? [] : postalMatching(geo, query)), ...codesMatching(geo, upper)];
  } else {
    const q = normalise(query);
    const letters = /^[A-Za-z]{1,2}$/.test(query) ? upper : undefined;
    items = [...(letters === undefined ? [] : areasMatching(geo, letters)), ...(q === "" ? [] : byName(geo, q))];
  }
  const groups = grouped(query, collapsed(geo, items), show);
  return { query, groups, total: groups.reduce((n, g) => n + g.total, 0) };
}

/** The one place a search points at, when it matches exactly one. */
export const onlyMatch = (result: SearchResult): Item | undefined => (result.total === 1 ? result.groups[0]!.items[0] : undefined);

/** The level a `show=` value names (`wards`), if any. */
export const levelShown = (plural: string | null): Level | undefined => (Object.entries(PLURAL_OF) as [Level, string][]).find(([, p]) => p === plural)?.[0];
