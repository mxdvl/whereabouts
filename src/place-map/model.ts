/**
 * What the place map draws, built once from the geography: the list the page shows (`items`, each
 * with its marker label), the real boundaries underneath (`ground`), every postcode (`points`) and
 * the faint surroundings. Pure: no I/O, so it runs on Workers like the rest.
 *
 * See GitHub issue 37 and pull request 38, and `identity.ts` for what a marker says.
 */
import { toBng } from "../bng.ts";
import { polygons } from "../render.ts";
import { WardCode } from "../codes.ts";
import { countByWard } from "./counts.ts";
import { areas as allAreas, authorities as allAuthorities, linksFor, nations as allNations, pathFor, postcodesIn, regions as allRegions, type Geography, type Link, type Place } from "../places.ts";
import { postcodeProvenance } from "../queries.ts";
import type { Bounds } from "../wards.ts";
import { isIdentity, markedKey, markerLabel } from "./identity.ts";

export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;
export type Area = Readonly<{ name: string; outline: Outline }>;

/** One entry of the list on the page, in page order. */
export type Item = Readonly<{
  name: string;
  href: string;
  /** What its marker says: its code suffix, or its place in the list, counted from 1. The page's list prints the same. */
  label: string;
  /** What the page prints after the name: postcodes in a sector, wards in an authority. */
  count?: number;
  /** Where its postcodes are centred (a postcode near their median), when it is made of postcodes. */
  position?: readonly [number, number];
}>;

/** A real boundary under the map; a link when its `href` is not empty. `item` is its index in `items` when the list is of these. */
export type Ground = Area & Readonly<{ href: string; count?: number; item?: number }>;

/** A postcode: where it is and which list item it belongs to. `name` makes it a link when there are few. */
export type Point = Readonly<{ e: number; n: number; item: number; postcode: string }>;

export type AltInput = Readonly<{
  level: Place["level"];
  /** `District BN1`: what it is, then its code. */
  title: string;
  /** The context line: where it is and how many postcodes. */
  context: string;
  /** Muted second line: the vintage. */
  vintage: string;
  attribution: readonly string[];
  /** What the list items are, plural (`sectors`). */
  itemUnit: string;
  /** Do the markers say each place's code (areas, districts, sectors) rather than its position? */
  identity: boolean;
  /** What comes before the part of the code a marker shows (`BN` for the districts of BN); empty when it is the whole code or a position. */
  codePrefix: string;
  items: readonly Item[];
  /** What is counted on `ground` and `items`, plural (`postcodes`), when anything is. */
  unit: string | undefined;
  /** What the items' counts count (`wards` for the regions of a nation), when it is not `unit`. */
  itemCountUnit: string | undefined;
  ground: readonly Ground[];
  points: readonly Point[];
  /** Faint surroundings in view, as outlines only. */
  surroundings: (visible: Bounds) => readonly Area[];
  /** The accessible name and a description of the map. */
  name: string;
  description: string;
  /** The place the map is about, to say where we are in a caption. */
  place: Place;
}>;

export const plural = (count: number, word: string, many = word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`) => `${count.toLocaleString("en-GB")} ${count === 1 ? word : many}`;
const sectorOf = (postcode: string): string => postcode.slice(0, -2);
const districtOf = (postcode: string): string => postcode.slice(0, postcode.indexOf(" "));

/** `A, B and C`, or `A, B, C and 8 more`. */
export function names(list: readonly string[], most = 3): string {
  if (list.length <= most) return list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  return `${list.slice(0, most).join(", ")}, and ${list.length - most} more`;
}

/** The list the page marks for a level, and the unit of its items. */
function listOf(geo: Geography, target: Place): Readonly<{ links: readonly Link[]; unit: string }> {
  const { contains } = linksFor(geo, target).links;
  const key = markedKey(target.level, contains);
  const unit = key === undefined ? "" : key === "authorities" ? "local authorities" : key;
  return { links: key === undefined ? [] : (contains[key] ?? []), unit };
}

/** The postcode nearest the median of the group: a tidy centre that is always on a postcode. */
function centre(points: readonly Point[]): readonly [number, number] | undefined {
  if (points.length === 0) return undefined;
  const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const me = middle(points.map((p) => p.e)), mn = middle(points.map((p) => p.n));
  const nearest = points.reduce((a, b) => (Math.hypot(b.e - me, b.n - mn) < Math.hypot(a.e - me, a.n - mn) ? b : a));
  return [nearest.e, nearest.n];
}

const LEVEL_NAME: Readonly<Record<string, string>> = {
  nation: "Nation", region: "Region", authority: "Local authority", area: "Postcode area", district: "Postcode district", sector: "Postcode sector",
};

/** Everything an alternative needs to draw the map of a place; `undefined` for a ward or postcode, which keep their own map. */
export function altInputFor(geo: Geography, target: Place): AltInput | undefined {
  const { wards, postcodes, outlines } = geo;
  if (!["nation", "region", "authority", "area", "district", "sector"].includes(target.level)) return undefined;
  if (outlines === undefined && ["nation", "region", "area"].includes(target.level)) return undefined;
  const { attribution } = postcodeProvenance(wards, postcodes);
  const { links, unit: itemUnit } = listOf(geo, target);
  const authorityNames = new Map(allAuthorities(geo).map((p) => [p.code, p.name]));
  const regionNames = new Map(allRegions(geo).map((p) => [p.code, p.name]));
  const nationNames = new Map(allNations(geo).map((p) => [p.code, p.name]));
  const wardVintage = `Ward boundaries ${wards.vintage.toString()}`;
  const shapeLevel = target.level === "nation" ? (links[0]?.level === "region" ? "region" : "authority") : "authority";
  const identity = links[0] !== undefined && isIdentity(links[0].level);
  const base = { level: target.level, attribution, itemUnit, identity, codePrefix: identity && links[0]!.level !== "area" ? target.code : "", place: target, title: target.level === "nation" || target.level === "region" || target.level === "authority" ? target.name : `${LEVEL_NAME[target.level]} ${target.code}` } as const;
  const words = (n: number, w: string, many?: string) => plural(n, w, many);

  if (target.level === "nation" || target.level === "region" || target.level === "authority") {
    const level = target.level;
    const ground: Ground[] = links.flatMap((link, item): Ground[] => {
      if (level === "authority") {
        const ward = wards.get(WardCode.parse(link.code));
        return ward === undefined ? [] : [{ name: ward.name, outline: wards.outline(ward.code).geometry, href: link.path, item }];
      }
      const shape = outlines?.get(level === "nation" ? shapeLevel : "authority", link.code);
      return shape === undefined ? [] : [{ name: link.name, outline: shape.outline, href: link.path, item }];
    });
    const items = links.map((l, i): Item => ({ name: l.name, href: l.path, label: markerLabel(l, i + 1), ...(l.count === undefined ? {} : { count: l.count }) }));
    const shown = new Set(links.map((l) => l.code));
    const surroundings = (visible: Bounds): readonly Area[] => {
      if (level === "authority") return outlines === undefined ? [] : outlines.intersecting("authority", visible).filter((s) => s.code !== target.code).map((s) => ({ name: authorityNames.get(s.code) ?? s.code, outline: s.outline }));
      if (outlines === undefined) return [];
      const lower = level === "nation" ? "nation" : "region";
      return [
        ...outlines.intersecting(lower, visible).filter((s) => s.code !== target.code).map((s) => ({ name: (level === "nation" ? nationNames : regionNames).get(s.code) ?? s.code, outline: s.outline })),
        ...(level === "region" ? outlines.intersecting("nation", visible).filter((s) => s.code[0] !== target.code[0]).map((s) => ({ name: nationNames.get(s.code) ?? s.code, outline: s.outline })) : []),
      ].filter((a) => !shown.has(a.name));
    };
    const kind = level === "authority" ? "wards" : itemUnit;
    return {
      ...base, items, ground, points: [], unit: undefined, itemCountUnit: links[0]?.unit, surroundings,
      context: `${LEVEL_NAME[level]} with ${words(items.length, kind === "local authorities" ? "local authority" : kind.replace(/s$/, ""), kind)}`,
      vintage: level === "authority" ? wardVintage : `Boundaries ${outlines?.vintage ?? ""}`,
      name: `Map of ${target.name} and its ${itemUnit}, each a link to its page`,
      description: `${target.name} has ${items.length} ${itemUnit}, numbered on the map as in the list under it.`,
    };
  }

  // Levels made of postcodes.
  const records = postcodesIn(geo, target);
  const itemIndex = new Map(links.map((l, i) => [l.code, i]));
  const keyOf = (r: (typeof records)[number]): string => (target.level === "area" ? districtOf(r.postcode) : target.level === "district" ? sectorOf(r.postcode) : r.ward);
  const points: Point[] = records.flatMap((r) => {
    const item = itemIndex.get(keyOf(r));
    if (item === undefined) return [];
    const [e, n] = toBng(r.latitude, r.longitude);
    return [{ e, n, item, postcode: r.postcode }];
  });
  const bySectorItem = new Map<number, Point[]>();
  for (const p of points) (bySectorItem.get(p.item) ?? bySectorItem.set(p.item, []).get(p.item)!).push(p);
  const items = links.map((l, i): Item => {
    const label = markerLabel(l, i + 1);
    const position = centre(bySectorItem.get(i) ?? []);
    return { name: l.name, href: l.path, label, ...(l.count === undefined ? {} : { count: l.count }), ...(position === undefined ? {} : { position }) };
  });

  let ground: Ground[];
  let surroundings: AltInput["surroundings"];
  let where: string;
  if (target.level === "area") {
    const byAuthority = new Map<string, number>();
    for (const [ward, count] of countByWard(records)) {
      const lad = wards.get(WardCode.parse(ward))?.lad;
      if (lad !== undefined) byAuthority.set(lad, (byAuthority.get(lad) ?? 0) + count);
    }
    ground = [...byAuthority].toSorted(([a], [b]) => (authorityNames.get(a) ?? a).localeCompare(authorityNames.get(b) ?? b, "en")).flatMap(([lad, count]): Ground[] => {
      const shape = outlines?.get("authority", lad);
      return shape === undefined ? [] : [{ name: authorityNames.get(lad) ?? lad, outline: shape.outline, href: pathFor("authority", lad), count }];
    });
    surroundings = (visible) => outlines === undefined ? [] : outlines.intersecting("authority", visible).filter((s) => !byAuthority.has(s.code)).map((s) => ({ name: authorityNames.get(s.code) ?? s.code, outline: s.outline }));
    where = `in ${names(ground.map((g) => g.name))}`;
  } else {
    const counts = countByWard(records);
    ground = [...counts].toSorted(([a], [b]) => (wards.get(WardCode.parse(a))?.name ?? a).localeCompare(wards.get(WardCode.parse(b))?.name ?? b, "en")).flatMap(([code, count]): Ground[] => {
      const ward = wards.get(WardCode.parse(code));
      return ward === undefined ? [] : [{ name: ward.name, outline: wards.outline(ward.code).geometry, href: pathFor("ward", code), count, ...(target.level === "sector" && itemIndex.has(code) ? { item: itemIndex.get(code)! } : {}) }];
    });
    const shown = new Set(counts.keys());
    surroundings = (visible) => wards.intersecting(visible).filter((w) => !shown.has(w.code)).map((w) => ({ name: w.name, outline: wards.outline(w.code).geometry }));
    const lads = [...new Set(ground.map((g) => wards.get(WardCode.parse(g.href.split("/").at(-1)!))?.ladName).filter((x) => x !== undefined))].toSorted((a, b) => a.localeCompare(b, "en"));
    where = `in ${names(lads)}`;
  }
  const total = records.length;
  const what = LEVEL_NAME[target.level]!.toLowerCase();
  return {
    ...base, items, ground, points, unit: "postcodes", itemCountUnit: "postcodes", surroundings,
    context: `${where[0]!.toUpperCase()}${where.slice(1)} · ${plural(total, "postcode")}`,
    vintage: target.level === "area" ? `Authority boundaries ${outlines?.vintage ?? ""}` : `Ward boundaries ${wards.vintage.toString()}`,
    name: `Map of the postcodes of ${what} ${target.code}, each place a link to its page`,
    description: `${plural(total, "postcode")} in ${plural(ground.length, target.level === "area" ? "local authority" : "ward", target.level === "area" ? "local authorities" : "wards")}. A ${what} has no official boundary, so none is drawn. ${items.length} ${itemUnit}, numbered as in the list under the map.`,
  };
}

/** The index maps: the two nations (marked by position), or every postcode area (marked by its code, at the middle of its wards' postcodes). */
export function indexInputFor(geo: Geography, kind: "nations" | "areas"): AltInput | undefined {
  const { wards, postcodes, outlines } = geo;
  if (outlines === undefined) return undefined;
  const { attribution } = postcodeProvenance(wards, postcodes);
  const nationPlaces = allNations(geo);
  const ground: Ground[] = outlines.all("nation").flatMap((shape): Ground[] => {
    const place = nationPlaces.find((p) => p.code === shape.code);
    return place === undefined ? [] : [{ name: place.name, outline: shape.outline, href: kind === "nations" ? place.path : "", ...(kind === "nations" ? { item: nationPlaces.indexOf(place) } : {}) }];
  });
  const common = { level: "nation", attribution, place: nationPlaces[0]!, ground, points: [], unit: undefined, itemCountUnit: undefined, surroundings: () => [], codePrefix: "" } as const;
  if (kind === "nations") {
    return {
      ...common, title: "England and Wales", context: `${plural(nationPlaces.length, "nation")}`, vintage: `Boundaries ${outlines.vintage}`, itemUnit: "nations", identity: false,
      items: nationPlaces.map((p, i): Item => ({ name: p.name, href: p.path, label: markerLabel(p, i + 1) })),
      name: "Map of England and Wales, each nation a link to its page",
      description: `${nationPlaces.length} nations, numbered on the map as in the list under it.`,
    };
  }
  const places = allAreas(geo);
  const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
  const at = new Map<string, { es: number[]; ns: number[] }>();
  for (const ward of wards.wards) {
    const areaCounts = postcodes.wardAreas(ward.code);
    if (areaCounts.size === 0) continue;
    const ring = polygons(wards.outline(ward.code).geometry)[0]?.[0];
    if (ring === undefined) continue;
    let e = 0, nn = 0;
    for (const [x, y] of ring) { e += x!; nn += y!; }
    for (const [area, count] of areaCounts) {
      const sums = at.get(area) ?? at.set(area, { es: [], ns: [] }).get(area)!;
      // A ward counts once per ten postcodes it gives the area, at least once: a weighted median without a sort of millions.
      for (let i = 0; i < Math.max(1, Math.round(count / 10)); i++) { sums.es.push(e / ring.length); sums.ns.push(nn / ring.length); }
    }
  }
  return {
    ...common, title: "Postcode areas", context: `${plural(places.length, "postcode area")} in England and Wales`, vintage: `Boundaries ${outlines.vintage}`, itemUnit: "postcode areas", identity: true,
    items: places.map((p, i): Item => {
      const sums = at.get(p.code);
      return { name: p.name, href: p.path, label: markerLabel(p, i + 1), ...(sums === undefined ? {} : { position: [middle(sums.es), middle(sums.ns)] as const }) };
    }),
    name: "Map of the postcode areas of England and Wales, each marker a link to its page",
    description: `${places.length} postcode areas, each marked by its code at the middle of its postcodes. An area has no official boundary, so none is drawn.`,
  };
}
