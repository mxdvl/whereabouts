/**
 * The place model: every level of place we know about and how they relate.
 * `linksFor` is the single source of links for the HTML pages, the JSON
 * responses and the MCP tools, so a link that exists for one exists for all.
 *
 * Two hierarchies meet at the ward and the postcode:
 *   administrative: nation > region > authority > ward   (Wales: nation > authority)
 *   postal:         area > district > sector > postcode
 * Parents (`up`) and children (`down`) stay inside one hierarchy, so a breadcrumb
 * is just the chain of first parents. `across` is a neighbour at the same level.
 * `also` crosses between hierarchies (a postcode's ward, a ward's sectors).
 *
 * No I/O and no `node:*`, so it runs on Workers.
 */
import { WardCode } from "./codes.ts";
import { Postcode, type PostcodeLookup, type PostcodeRecord } from "./postcode.ts";
import type { Ward } from "./ward.ts";
import type { WardIndex } from "./wards.ts";

export const LEVELS = ["nation", "region", "authority", "ward", "area", "district", "sector", "postcode"] as const;
export type Level = (typeof LEVELS)[number];

export type Geography = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup }>;

/** One place: enough to name it and link to it. `code` is canonical (`E9 5`, not `E9-5`). */
export type Place = Readonly<{ level: Level; code: string; name: string; path: string }>;

/** A place as seen from another, optionally with how much of something it holds. */
export type Link = Place & Readonly<{ count?: number; unit?: Unit }>;
export type Unit = "postcodes" | "wards" | "authorities" | "regions" | "districts" | "sectors";

export type Links = Readonly<{
  up: readonly Link[];
  down: readonly Link[];
  across: readonly Link[];
  also: readonly Link[];
}>;

/** Lists of postcodes are capped; a sector has up to a few hundred. */
export const MAX_POSTCODES = 300;

const SEGMENT: Readonly<Record<Level, string>> = {
  nation: "nations",
  region: "regions",
  authority: "authorities",
  ward: "wards",
  area: "areas",
  district: "districts",
  sector: "sectors",
  postcode: "postcodes",
};

/** `E9 5` -> `E9-5`: the form codes take in URLs. */
export const toSegment = (code: string): string => code.replaceAll(" ", "-");

export const pathFor = (level: Level, code: string): string => `/${SEGMENT[level]}/${toSegment(code)}`;

const place = (level: Level, code: string, name: string = code): Place => ({ level, code, name, path: pathFor(level, code) });
const link = (target: Place, count?: number, unit?: Unit): Link => (count === undefined ? target : { ...target, count, ...(unit === undefined ? {} : { unit }) });

const byName = (a: Place, b: Place) => a.name.localeCompare(b.name, "en") || a.code.localeCompare(b.code, "en");
const byCode = (a: Place, b: Place) => a.code.localeCompare(b.code, "en", { numeric: true });

// --- postal breakdown, computed once per area ---

type AreaStats = Readonly<{
  /** sector -> ward -> postcodes. */
  sectors: ReadonlyMap<string, ReadonlyMap<string, number>>;
  /** district -> its sectors, sorted. */
  districts: ReadonlyMap<string, readonly string[]>;
}>;

const statsCache = new WeakMap<PostcodeLookup, Map<string, AreaStats>>();

function areaStats({ postcodes }: Geography, area: string): AreaStats {
  const cache = statsCache.get(postcodes) ?? statsCache.set(postcodes, new Map()).get(postcodes)!;
  const known = cache.get(area);
  if (known !== undefined) return known;
  const sectors = new Map<string, Map<string, number>>();
  for (const record of postcodes.inArea(area)) {
    const sector = record.postcode.slice(0, -2);
    const wards = sectors.get(sector) ?? sectors.set(sector, new Map()).get(sector)!;
    wards.set(record.ward, (wards.get(record.ward) ?? 0) + 1);
  }
  const districts = new Map<string, string[]>();
  for (const sector of sectors.keys()) {
    const district = sector.slice(0, sector.indexOf(" "));
    (districts.get(district) ?? districts.set(district, []).get(district)!).push(sector);
  }
  const stats = { sectors, districts };
  cache.set(area, stats);
  return stats;
}

const areaOf = (code: string): string => /^[A-Z]+/.exec(code)![0];
const districtOf = (sector: string): string => sector.slice(0, sector.indexOf(" "));

const sum = (counts: Iterable<number>): number => [...counts].reduce((a, b) => a + b, 0);

/** Add `n` under `key`. */
const bump = (map: Map<string, number>, key: string, n: number) => map.set(key, (map.get(key) ?? 0) + n);

// --- administrative indexes, computed once per ward index ---

type Admin = Readonly<{
  byAuthority: ReadonlyMap<string, readonly Ward[]>;
  authorityNeighbours: ReadonlyMap<string, readonly string[]>;
}>;

const adminCache = new WeakMap<WardIndex, Admin>();

function admin(wards: WardIndex): Admin {
  const known = adminCache.get(wards);
  if (known !== undefined) return known;
  const byAuthority = new Map<string, Ward[]>();
  for (const ward of wards.wards) (byAuthority.get(ward.lad) ?? byAuthority.set(ward.lad, []).get(ward.lad)!).push(ward);
  const neighbours = new Map<string, Set<string>>();
  for (const ward of wards.wards) {
    for (const code of ward.neighbours) {
      const other = wards.get(code);
      if (other === undefined || other.lad === ward.lad) continue;
      // Both directions, whatever order the ward data lists the pair in, so neighbours are always mutual.
      (neighbours.get(ward.lad) ?? neighbours.set(ward.lad, new Set()).get(ward.lad)!).add(other.lad);
      (neighbours.get(other.lad) ?? neighbours.set(other.lad, new Set()).get(other.lad)!).add(ward.lad);
    }
  }
  const made = {
    byAuthority,
    authorityNeighbours: new Map([...neighbours].map(([lad, set]) => [lad, [...set].toSorted()])),
  };
  adminCache.set(wards, made);
  return made;
}

const nationOf = ({ postcodes }: Geography, code: string): Place | undefined => {
  const entry = [...postcodes.hierarchy.nations].find(([nation]) => nation[0] === code[0]);
  return entry === undefined ? undefined : place("nation", entry[0], entry[1]);
};

const authorityPlace = ({ wards }: Geography, lad: string): Place | undefined => {
  const ward = admin(wards).byAuthority.get(lad)?.[0];
  return ward === undefined ? undefined : place("authority", lad, ward.ladName);
};

const wardPlace = (ward: Ward): Place => place("ward", ward.code, ward.name);

// --- resolving places ---

/** The canonical place for a level and code (any case, `-` or space), or `undefined`. */
export function placeAt(geo: Geography, level: Level, input: string): Place | undefined {
  const { wards, postcodes } = geo;
  const text = input.trim().toUpperCase();
  switch (level) {
    case "nation": {
      const name = postcodes.hierarchy.nations.get(text);
      return name === undefined ? undefined : place("nation", text, name);
    }
    case "region": {
      const name = postcodes.hierarchy.regions.get(text);
      return name === undefined ? undefined : place("region", text, name);
    }
    case "authority":
      return authorityPlace(geo, text);
    case "ward": {
      const code = WardCode.safeParse(text);
      const ward = code.success ? wards.get(code.data) : undefined;
      return ward === undefined ? undefined : wardPlace(ward);
    }
    case "area":
      return postcodes.areas.includes(text) ? place("area", text) : undefined;
    case "district": {
      if (!/^[A-Z]{1,2}[0-9][A-Z0-9]?$/.test(text)) return undefined;
      return areaStats(geo, areaOf(text)).districts.has(text) ? place("district", text) : undefined;
    }
    case "sector": {
      const sector = text.replaceAll("-", " ").replace(/\s+/g, " ");
      if (!/^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9]$/.test(sector)) return undefined;
      return areaStats(geo, areaOf(sector)).sectors.has(sector) ? place("sector", sector) : undefined;
    }
    case "postcode": {
      const parsed = Postcode.safeParse(text.replaceAll("-", " ").replace(/\s+/g, " "));
      return parsed.success && postcodes.find(parsed.data) !== undefined ? place("postcode", parsed.data) : undefined;
    }
  }
}

/** What a person typed for a postcode area, district, sector or unit, in any case or spacing. */
export type Typed = Readonly<{ level: "area" | "district" | "sector" | "postcode"; code: string }>;

export function parseTyped(input: string): Typed | undefined {
  const text = input.toUpperCase().replaceAll("-", " ").trim();
  if (!/^[A-Z0-9 ]+$/.test(text)) return undefined;
  const parts = text.split(/\s+/);
  const compact = parts.join("");
  if (/^[A-Z]{1,2}$/.test(compact)) return { level: "area", code: compact };
  if (parts.length === 1 && /^[A-Z]{1,2}[0-9][A-Z0-9]?$/.test(compact)) return { level: "district", code: compact };
  if (/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9]$/.test(compact) && (parts.length === 1 || /^[0-9]$/.test(parts.at(-1)!))) {
    return { level: "sector", code: `${compact.slice(0, -1)} ${compact.slice(-1)}` };
  }
  if (/^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$/.test(compact)) return { level: "postcode", code: `${compact.slice(0, -3)} ${compact.slice(-3)}` };
  return undefined;
}

/**
 * Resolve typed text to a place. `N19` is the district N19 and `N1 9` the sector;
 * a compact form that is no district is tried as a sector (`E95` is `E9 5`).
 */
export function findTyped(geo: Geography, input: string): Place | undefined {
  const typed = parseTyped(input);
  if (typed === undefined) return undefined;
  const exact = placeAt(geo, typed.level, typed.code);
  if (exact !== undefined || typed.level !== "district") return exact;
  const compact = typed.code;
  return placeAt(geo, "sector", `${compact.slice(0, -1)} ${compact.slice(-1)}`);
}

export const nations = (geo: Geography): readonly Place[] =>
  [...geo.postcodes.hierarchy.nations].map(([code, name]) => place("nation", code, name)).toSorted(byName);

export const areas = (geo: Geography): readonly Place[] => geo.postcodes.areas.map((code) => place("area", code));

// --- postcode records ---

/** The postcodes in an area, district or sector, sorted. */
export function postcodesIn(geo: Geography, target: Place): readonly PostcodeRecord[] {
  const records = geo.postcodes.inArea(areaOf(target.code));
  if (target.level === "area") return records;
  const prefix = target.level === "district" ? `${target.code} ` : target.code;
  return records.filter((r) => r.postcode.startsWith(prefix));
}

// --- the single source of links ---

export type LinkSet = Readonly<{ links: Links; /** How many children there are in all, when `links.down` was capped. */ downTotal: number }>;

const EMPTY: Links = { up: [], down: [], across: [], also: [] };

/** Wards (with a boundary) and authorities that postcodes fall in, with counts. */
function wardsAndAuthorities(geo: Geography, counts: ReadonlyMap<string, number>): Readonly<{ wards: readonly Link[]; authorities: readonly Link[] }> {
  const wards: Link[] = [];
  const byAuthority = new Map<string, number>();
  for (const [code, n] of counts) {
    const ward = WardCode.safeParse(code).data === undefined ? undefined : geo.wards.get(code as WardCode);
    if (ward === undefined) continue;
    wards.push(link(wardPlace(ward), n, "postcodes"));
    bump(byAuthority, ward.lad, n);
  }
  const authorities = [...byAuthority].map(([lad, n]) => link(authorityPlace(geo, lad)!, n, "postcodes"));
  return { wards: wards.toSorted(byName), authorities: authorities.toSorted(byName) };
}

function wardCounts(stats: AreaStats, sectors: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const sector of sectors) for (const [ward, n] of stats.sectors.get(sector) ?? []) bump(counts, ward, n);
  return counts;
}

/** Every link from a place: where it sits, what it holds, what is next to it, and where else it appears. */
export function linksFor(geo: Geography, target: Place): LinkSet {
  const { wards, postcodes } = geo;
  const only = (links: Partial<Links>, downTotal?: number): LinkSet => {
    const full = { ...EMPTY, ...links };
    return { links: full, downTotal: downTotal ?? full.down.length };
  };

  switch (target.level) {
    case "nation": {
      const { regions, authorities } = postcodes.hierarchy;
      const regionLinks = [...regions].filter(([code]) => code[0] === target.code[0]).map(([code, name]) => place("region", code, name));
      if (regionLinks.length > 0) {
        const wardsIn = (region: string) => sum([...authorities].filter(([, parent]) => parent === region).map(([lad]) => admin(wards).byAuthority.get(lad)?.length ?? 0));
        return only({ down: regionLinks.toSorted(byName).map((r) => link(r, wardsIn(r.code), "wards")) });
      }
      const direct = [...authorities].filter(([, parent]) => parent === target.code).map(([lad]) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return only({ down: direct.toSorted(byName).map((p) => link(p, admin(wards).byAuthority.get(p.code)!.length, "wards")) });
    }
    case "region": {
      const nation = nationOf(geo, target.code);
      const children = [...postcodes.hierarchy.authorities].filter(([, parent]) => parent === target.code).map(([lad]) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return only({
        up: nation === undefined ? [] : [nation],
        down: children.toSorted(byName).map((p) => link(p, admin(wards).byAuthority.get(p.code)!.length, "wards")),
      });
    }
    case "authority": {
      const parentCode = postcodes.hierarchy.authorities.get(target.code);
      const parent = parentCode === undefined ? undefined : (placeAt(geo, "region", parentCode) ?? placeAt(geo, "nation", parentCode));
      const members = admin(wards).byAuthority.get(target.code) ?? [];
      const counts = new Map<string, number>();
      const districts = new Map<string, number>();
      const areaSet = new Set(members.flatMap((w) => [...postcodes.wardAreas(w.code).keys()]));
      for (const area of areaSet) {
        const stats = areaStats(geo, area);
        for (const [sector, byWard] of stats.sectors) {
          for (const ward of members) {
            const n = byWard.get(ward.code);
            if (n !== undefined) bump(districts, districtOf(sector), n);
          }
        }
      }
      for (const ward of members) counts.set(ward.code, sum(postcodes.wardAreas(ward.code).values()));
      const neighbours = (admin(wards).authorityNeighbours.get(target.code) ?? []).map((lad) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return only({
        up: parent === undefined ? [] : [parent],
        down: members.map((w) => link(wardPlace(w), counts.get(w.code), "postcodes")).toSorted(byName),
        across: neighbours.toSorted(byName),
        also: [...districts].map(([code, n]) => link(place("district", code), n, "postcodes")).toSorted(byCode),
      });
    }
    case "ward": {
      const ward = wards.get(WardCode.parse(target.code))!;
      const authority = authorityPlace(geo, ward.lad);
      const districts = new Map<string, number>();
      const sectors = new Map<string, number>();
      for (const area of postcodes.wardAreas(ward.code).keys()) {
        for (const [sector, byWard] of areaStats(geo, area).sectors) {
          const n = byWard.get(ward.code);
          if (n === undefined) continue;
          sectors.set(sector, n);
          bump(districts, districtOf(sector), n);
        }
      }
      return only({
        up: authority === undefined ? [] : [authority],
        across: ward.neighbours.map((code) => wards.get(code)).filter((w) => w !== undefined).map(wardPlace).toSorted(byCode),
        also: [
          ...[...districts].map(([code, n]) => link(place("district", code), n, "postcodes")).toSorted(byCode),
          ...[...sectors].map(([code, n]) => link(place("sector", code), n, "postcodes")).toSorted(byCode),
        ],
      });
    }
    case "area": {
      const stats = areaStats(geo, target.code);
      const { authorities } = wardsAndAuthorities(geo, wardCounts(stats, [...stats.sectors.keys()]));
      return only({
        down: [...stats.districts].map(([code, sectors]) => link(place("district", code), sum(sectors.map((s) => sum(stats.sectors.get(s)!.values()))), "postcodes")).toSorted(byCode),
        also: authorities,
      });
    }
    case "district": {
      const stats = areaStats(geo, areaOf(target.code));
      const sectors = stats.districts.get(target.code) ?? [];
      const { wards: inWards, authorities } = wardsAndAuthorities(geo, wardCounts(stats, sectors));
      return only({
        up: [place("area", areaOf(target.code))],
        down: sectors.map((s) => link(place("sector", s), sum(stats.sectors.get(s)!.values()), "postcodes")).toSorted(byCode),
        also: [...inWards, ...authorities],
      });
    }
    case "sector": {
      const stats = areaStats(geo, areaOf(target.code));
      const { wards: inWards, authorities } = wardsAndAuthorities(geo, stats.sectors.get(target.code) ?? new Map());
      const all = postcodesIn(geo, target);
      return only(
        {
          up: [place("district", districtOf(target.code))],
          down: all.slice(0, MAX_POSTCODES).map((r) => place("postcode", r.postcode)),
          also: [...inWards, ...authorities],
        },
        all.length,
      );
    }
    case "postcode": {
      const record = postcodes.find(Postcode.parse(target.code))!;
      const ward = wards.get(record.ward);
      const authority = ward === undefined ? undefined : authorityPlace(geo, ward.lad);
      return only({
        up: [place("sector", target.code.slice(0, -2))],
        also: [...(ward === undefined ? [] : [wardPlace(ward)]), ...(authority === undefined ? [] : [authority])],
      });
    }
  }
}

/** The first parent of a place, cheaply (no postcode files are read except for a postcode's own area). */
function parentOf(geo: Geography, target: Place): Place | undefined {
  switch (target.level) {
    case "nation":
    case "area":
      return undefined;
    case "region":
      return nationOf(geo, target.code);
    case "authority": {
      const parent = geo.postcodes.hierarchy.authorities.get(target.code);
      return parent === undefined ? undefined : (placeAt(geo, "region", parent) ?? placeAt(geo, "nation", parent));
    }
    case "ward": {
      const ward = geo.wards.get(WardCode.parse(target.code));
      return ward === undefined ? undefined : authorityPlace(geo, ward.lad);
    }
    case "district":
      return place("area", areaOf(target.code));
    case "sector":
      return place("district", districtOf(target.code));
    case "postcode":
      return place("sector", target.code.slice(0, -2));
  }
}

/** Ancestors, root first, by following each place's first parent. Excludes the place itself. */
export function ancestors(geo: Geography, target: Place): readonly Place[] {
  const chain: Place[] = [];
  for (let current = parentOf(geo, target); current !== undefined; current = parentOf(geo, current)) chain.unshift(current);
  return chain;
}

/** The page URL for a link, from an origin or base URL such as `https://whereabouts.mxdvl.com`. */
export const urlFor = (base: string, target: Pick<Place, "path">): string => `${base.replace(/\/+$/, "")}${target.path}`;

/** A link as JSON for scripts and models: relative `path` and absolute `url`. */
export function linkOut(base: string, target: Link) {
  return {
    level: target.level,
    code: target.code,
    name: target.name,
    path: target.path,
    url: urlFor(base, target),
    ...(target.count === undefined ? {} : { count: target.count, unit: target.unit }),
  };
}
export type LinkOut = ReturnType<typeof linkOut>;

export const linksOut = (base: string, { up, down, across, also }: Links) => ({
  up: up.map((l) => linkOut(base, l)),
  down: down.map((l) => linkOut(base, l)),
  across: across.map((l) => linkOut(base, l)),
  also: also.map((l) => linkOut(base, l)),
});

export const BASE_URL = "https://whereabouts.mxdvl.com";
