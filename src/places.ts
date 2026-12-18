/**
 * The place model: every level of place we know about and how they relate.
 * `linksFor` is the single source of links for the HTML pages, the JSON
 * responses and the MCP tools, so a link that exists for one exists for all.
 *
 * Two hierarchies meet at the ward and the postcode:
 *   administrative: nation > region > authority > ward   (Wales: nation > authority)
 *   postal:         area > district > sector > postcode
 * Relations are named by what they are, never a generic bucket:
 *   parents:    the places this one sits in, keyed by level (a postcode has all seven)
 *   contains:   the places it holds or whose postcodes it overlaps, keyed by plural level
 *   neighbours: the same kind of place next to it (wards, authorities)
 * The breadcrumb is the chain of first parents within one hierarchy.
 *
 * No I/O and no `node:*`, so it runs on Workers.
 */
import { WardCode } from "./codes.ts";
import { Postcode, type PostcodeLookup, type PostcodeRecord } from "./postcode.ts";
import type { Outlines } from "./outlines.ts";
import type { PostalShapes } from "./postal-map.ts";
import type { Ward } from "./ward.ts";
import type { WardShapes } from "./ward-shapes.ts";
import type { WardIndex } from "./wards.ts";

export const LEVELS = ["nation", "region", "authority", "ward", "area", "district", "sector", "postcode"] as const;
export type Level = (typeof LEVELS)[number];

/** `outlines` (authorities, regions, nations dissolved from the wards) is only needed for maps; pages show none without it. */
export type Geography = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup; outlines?: Outlines; postal?: PostalShapes }>;
/** What drawing a map needs: the wards with their shapes. Build time only (`pipeline/site.ts`); the Worker has none. */
export type ShapedGeography = Readonly<Omit<Geography, "wards"> & { wards: WardShapes }>;

/** One place: enough to name it and link to it. `code` is canonical (`E9 5`, not `E9-5`). */
export type Place = Readonly<{ level: Level; code: string; name: string; path: string }>;

/** A place as seen from another, optionally with how much of something it holds. */
export type Link = Place & Readonly<{ count?: number; unit?: Unit }>;
export type Unit = "postcodes" | "wards" | "authorities" | "regions" | "districts" | "sectors";

export type Plural = "nations" | "regions" | "authorities" | "wards" | "areas" | "districts" | "sectors" | "postcodes";

/** `parents` by the level of the parent; `contains` by the plural level of the children; `neighbours` likewise. */
export type Links = Readonly<{
  parents: Readonly<Partial<Record<Level, Link>>>;
  contains: Readonly<Partial<Record<Plural, readonly Link[]>>>;
  neighbours: Readonly<Partial<Record<"wards" | "authorities", readonly Link[]>>>;
}>;

export const PLURAL_OF: Readonly<Record<Level, Plural>> = {
  nation: "nations", region: "regions", authority: "authorities", ward: "wards", area: "areas", district: "districts", sector: "sectors", postcode: "postcodes",
};

/** Every link in a set, in a stable order: parents, then what it contains, then neighbours. */
export const allLinks = ({ parents, contains, neighbours }: Links): readonly Link[] => [
  ...Object.values(parents),
  ...Object.values(contains).flat(),
  ...Object.values(neighbours).flat(),
];

/** Lists of postcodes are capped; a sector has up to a few hundred. */
export const MAX_POSTCODES = 300;

/** The two slices of the geography: the first path segment of every place page. */
export const SLICES = ["administrative", "postal", "postcode"] as const;
export type SliceName = (typeof SLICES)[number];

const POSTAL_LEVELS: readonly Level[] = ["area", "district", "sector"];

/** `E9 5` -> `e9-5`: the form postal codes take in URLs. */
export const toSegment = (code: string): string => code.toLowerCase().replaceAll(" ", "-");

/**
 * `/administrative/E05009374` (the GSS code is the identity), `/postal/e9-5` (area, district, sector: lowercase, `-` for
 * the space) or `/postcode/e9-5qt`. Postcode units have their own prefix so that robots.txt can ask crawlers to stay out
 * of the 1.6 million Worker-rendered pages: a rule cannot say "a path ending in two letters".
 */
export const pathFor = (level: Level, code: string): string =>
  level === "postcode" ? `/postcode/${toSegment(code)}` : POSTAL_LEVELS.includes(level) ? `/postal/${toSegment(code)}` : `/administrative/${code}`;

/** The administrative level a GSS code belongs to, from its three-character prefix. */
export function administrativeLevel(code: string): Level | undefined {
  const kind = /^[EW](\d\d)\d{6}$/.exec(code)?.[1];
  if (kind === undefined) return undefined;
  if (kind === "05") return "ward";
  if (kind === "12") return "region";
  if (kind === "92") return "nation";
  return ["06", "07", "08", "09"].includes(kind) ? "authority" : undefined;
}

/** The postal level a lowercase path segment under `/postal/` spells (`hp`, `hp11`, `hp11-1`), by its shape alone. */
export function postalLevel(segment: string): Level | undefined {
  if (/^[a-z]{1,2}$/.test(segment)) return "area";
  if (/^[a-z]{1,2}\d[a-z\d]?$/.test(segment)) return "district";
  if (/^[a-z]{1,2}\d[a-z\d]?-\d$/.test(segment)) return "sector";
  return undefined;
}

/** A postcode unit segment under `/postcode/` (`hp11-1aa`). */
export const isPostcodeSegment = (segment: string): boolean => /^[a-z]{1,2}\d[a-z\d]?-\d[a-z]{2}$/.test(segment);

/** The level a place path names, or `undefined` for a segment that spells none. Strict: no case folding, so one URL per place. */
export const levelOfPath = (slice: string, segment: string): Level | undefined =>
  slice === "administrative" ? administrativeLevel(segment) : slice === "postal" ? postalLevel(segment) : slice === "postcode" ? (isPostcodeSegment(segment) ? "postcode" : undefined) : undefined;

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

/** The districts and sectors of an area that exist, with how many postcodes each holds. */
export function postalCodes(geo: Geography, area: string): Readonly<{ districts: ReadonlyMap<string, number>; sectors: ReadonlyMap<string, number> }> {
  if (!geo.postcodes.areas.includes(area)) return { districts: new Map(), sectors: new Map() };
  const stats = areaStats(geo, area);
  const sectors = new Map([...stats.sectors].map(([code, wards]) => [code, sum(wards.values())]));
  const districts = new Map([...stats.districts].map(([code, list]) => [code, sum(list.map((s) => sectors.get(s)!))]));
  return { districts, sectors };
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

/** Every local authority with a ward in the data. */
export function authorities(geo: Geography): readonly Place[] {
  return [...admin(geo.wards).byAuthority.keys()].map((lad) => authorityPlace(geo, lad)).filter((p) => p !== undefined).toSorted(byName);
}

export const regions = (geo: Geography): readonly Place[] =>
  [...geo.postcodes.hierarchy.regions].map(([code, name]) => place("region", code, name)).toSorted(byName);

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

/** `postcodesTotal` is how many postcodes there are in all, when `contains.postcodes` was capped. */
export type LinkSet = Readonly<{ links: Links; postcodesTotal?: number }>;

/** The parents a place has, in level order. */
const parentsOf = (...found: readonly (Place | undefined)[]): Links["parents"] =>
  Object.fromEntries(LEVELS.flatMap((level) => found.filter((p) => p?.level === level).slice(0, 1).map((p) => [level, p!])));

/** Contains and neighbours without empty lists, apart from the lists a page must explain when empty. */
const trimmed = <K extends string>(lists: Partial<Record<K, readonly Link[]>>, keep: readonly K[] = []): Partial<Record<K, readonly Link[]>> =>
  Object.fromEntries(Object.entries<readonly Link[] | undefined>(lists).filter(([key, list]) => list !== undefined && (list.length > 0 || keep.includes(key as K)))) as Partial<Record<K, readonly Link[]>>;

/** The administrative parents of an authority: itself, its region (England) and its nation. */
function authorityChain(geo: Geography, lad: string): readonly (Place | undefined)[] {
  const authority = authorityPlace(geo, lad);
  const parent = geo.postcodes.hierarchy.authorities.get(lad);
  const region = parent === undefined ? undefined : placeAt(geo, "region", parent);
  const nation = region === undefined ? (parent === undefined ? undefined : placeAt(geo, "nation", parent)) : nationOf(geo, region.code);
  return [nation, region, authority];
}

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

/** Every link from a place: what it sits in, what it holds or overlaps, and what is next to it. */
export function linksFor(geo: Geography, target: Place): LinkSet {
  const { wards, postcodes } = geo;
  const made = (links: Partial<{ parents: Links["parents"]; contains: Links["contains"]; neighbours: Links["neighbours"] }>, postcodesTotal?: number, keep: readonly ("wards" | "authorities")[] = []): LinkSet => ({
    links: { parents: links.parents ?? {}, contains: trimmed(links.contains ?? {}), neighbours: trimmed(links.neighbours ?? {}, keep) },
    ...(postcodesTotal === undefined ? {} : { postcodesTotal }),
  });
  const wardCount = (p: Place) => link(p, admin(wards).byAuthority.get(p.code)?.length ?? 0, "wards");

  switch (target.level) {
    case "nation": {
      const { regions, authorities } = postcodes.hierarchy;
      const regionLinks = [...regions].filter(([code]) => code[0] === target.code[0]).map(([code, name]) => place("region", code, name));
      if (regionLinks.length > 0) {
        const wardsIn = (region: string) => sum([...authorities].filter(([, parent]) => parent === region).map(([lad]) => admin(wards).byAuthority.get(lad)?.length ?? 0));
        return made({ contains: { regions: regionLinks.toSorted(byName).map((r) => link(r, wardsIn(r.code), "wards")) } });
      }
      const direct = [...authorities].filter(([, parent]) => parent === target.code).map(([lad]) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return made({ contains: { authorities: direct.toSorted(byName).map(wardCount) } });
    }
    case "region": {
      const children = [...postcodes.hierarchy.authorities].filter(([, parent]) => parent === target.code).map(([lad]) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return made({ parents: parentsOf(nationOf(geo, target.code)), contains: { authorities: children.toSorted(byName).map(wardCount) } });
    }
    case "authority": {
      const members = admin(wards).byAuthority.get(target.code) ?? [];
      const districts = new Map<string, number>();
      const areaSet = new Set(members.flatMap((w) => [...postcodes.wardAreas(w.code).keys()]));
      for (const area of areaSet) {
        for (const [sector, byWard] of areaStats(geo, area).sectors) {
          for (const ward of members) {
            const n = byWard.get(ward.code);
            if (n !== undefined) bump(districts, districtOf(sector), n);
          }
        }
      }
      const neighbours = (admin(wards).authorityNeighbours.get(target.code) ?? []).map((lad) => authorityPlace(geo, lad)).filter((p) => p !== undefined);
      return made(
        {
          parents: parentsOf(...authorityChain(geo, target.code).filter((p) => p?.level !== "authority")),
          contains: {
            wards: members.map((w) => link(wardPlace(w), sum(postcodes.wardAreas(w.code).values()), "postcodes")).toSorted(byName),
            districts: [...districts].map(([code, n]) => link(place("district", code), n, "postcodes")).toSorted(byCode),
          },
          neighbours: { authorities: neighbours.toSorted(byName) },
        },
        undefined,
        ["authorities"],
      );
    }
    case "ward": {
      const ward = wards.get(WardCode.parse(target.code))!;
      const districts = new Map<string, number>();
      const sectors = new Map<string, number>();
      const areaCounts = postcodes.wardAreas(ward.code);
      for (const area of areaCounts.keys()) {
        for (const [sector, byWard] of areaStats(geo, area).sectors) {
          const n = byWard.get(ward.code);
          if (n === undefined) continue;
          sectors.set(sector, n);
          bump(districts, districtOf(sector), n);
        }
      }
      return made(
        {
          parents: parentsOf(...authorityChain(geo, ward.lad)),
          contains: {
            areas: [...areaCounts].map(([code, n]) => link(place("area", code), n, "postcodes")).toSorted(byCode),
            districts: [...districts].map(([code, n]) => link(place("district", code), n, "postcodes")).toSorted(byCode),
            sectors: [...sectors].map(([code, n]) => link(place("sector", code), n, "postcodes")).toSorted(byCode),
          },
          neighbours: { wards: ward.neighbours.map((code) => wards.get(code)).filter((w) => w !== undefined).map(wardPlace).toSorted(byCode) },
        },
        undefined,
        ["wards"],
      );
    }
    case "area": {
      const stats = areaStats(geo, target.code);
      const { authorities } = wardsAndAuthorities(geo, wardCounts(stats, [...stats.sectors.keys()]));
      return made({
        contains: {
          districts: [...stats.districts].map(([code, sectors]) => link(place("district", code), sum(sectors.map((s) => sum(stats.sectors.get(s)!.values()))), "postcodes")).toSorted(byCode),
          authorities,
        },
      });
    }
    case "district": {
      const stats = areaStats(geo, areaOf(target.code));
      const sectors = stats.districts.get(target.code) ?? [];
      const { wards: inWards, authorities } = wardsAndAuthorities(geo, wardCounts(stats, sectors));
      return made({
        parents: parentsOf(place("area", areaOf(target.code))),
        contains: {
          sectors: sectors.map((s) => link(place("sector", s), sum(stats.sectors.get(s)!.values()), "postcodes")).toSorted(byCode),
          wards: inWards,
          authorities,
        },
      });
    }
    case "sector": {
      const stats = areaStats(geo, areaOf(target.code));
      const { wards: inWards, authorities } = wardsAndAuthorities(geo, stats.sectors.get(target.code) ?? new Map());
      const all = postcodesIn(geo, target);
      return made(
        {
          parents: parentsOf(place("area", areaOf(target.code)), place("district", districtOf(target.code))),
          contains: { postcodes: all.slice(0, MAX_POSTCODES).map((r) => place("postcode", r.postcode)), wards: inWards, authorities },
        },
        all.length,
      );
    }
    case "postcode": {
      const record = postcodes.find(Postcode.parse(target.code))!;
      const ward = wards.get(record.ward);
      const sector = target.code.slice(0, -2);
      return made({
        parents: parentsOf(
          ...(ward === undefined ? [] : [...authorityChain(geo, ward.lad), wardPlace(ward)]),
          place("area", areaOf(sector)),
          place("district", districtOf(sector)),
          place("sector", sector),
        ),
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

const mapValues = <K extends string, V, W>(record: Partial<Record<K, V>>, f: (v: V) => W): Partial<Record<K, W>> =>
  Object.fromEntries(Object.entries<V>(record as Record<string, V>).map(([k, v]) => [k, f(v)])) as Partial<Record<K, W>>;

/** `links` as JSON: `parents`, `contains` and `neighbours`, each entry a `LinkOut`. */
export const linksOut = (base: string, { parents, contains, neighbours }: Links) => ({
  parents: mapValues(parents, (l: Link) => linkOut(base, l)),
  contains: mapValues(contains, (list: readonly Link[]) => list.map((l) => linkOut(base, l))),
  neighbours: mapValues(neighbours, (list: readonly Link[]) => list.map((l) => linkOut(base, l))),
});

export const BASE_URL = "https://whereabouts.mxdvl.com";
