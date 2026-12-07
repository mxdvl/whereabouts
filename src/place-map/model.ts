/**
 * What the administrative place map draws, built once from the geography: the list the page shows
 * (`items`), the real boundaries underneath (`ground`) and the faint surroundings. Pure: no I/O, so it
 * runs on Workers like the rest. See GitHub issue 37 and pull request 38.
 */
import { WardCode } from "../codes.ts";
import { authorities as allAuthorities, linksFor, pathFor, nations as allNations, regions as allRegions, type Geography, type Link, type Place } from "../places.ts";
import { postcodeProvenance } from "../queries.ts";
import type { Bounds } from "../wards.ts";

export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;
export type Area = Readonly<{ name: string; outline: Outline }>;

/** One entry of the list on the page, in page order. */
export type Item = Readonly<{
  name: string;
  href: string;
  /** What the page prints after the name: postcodes in a sector, wards in an authority. */
  count?: number;
  /** Where to put its name, when its own shape does not say. */
  position?: readonly [number, number];
}>;

/** A real boundary under the map; a link when its `href` is not empty. `item` is its index in `items` when the list is of these. */
export type Ground = Area & Readonly<{ href: string; count?: number; item?: number }>;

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
  items: readonly Item[];
  /** What is counted on `ground` and `items`, plural (`postcodes`), when anything is. */
  unit: string | undefined;
  ground: readonly Ground[];
  /** Postcode locations as tiny unlabelled dots, for the sector view only; never links. Easting and northing in BNG metres. */
  dots?: readonly (readonly [number, number])[];
  /** The place the map is about, filled and outlined in the accent. Absent on the index map. */
  selected?: Area;
  /** Its direct parent's boundary, in the text colour. */
  parent?: Area;
  /** Every sibling (same parent, same level), a ground tint, each a link. */
  siblings?: readonly (Area & Readonly<{ href: string }>)[];
  /** Faint surroundings in view, as outlines only. */
  surroundings: (visible: Bounds) => readonly Area[];
  /** The accessible name and a description of the map. */
  name: string;
  description: string;
  /** The place the map is about, to say where we are in a caption. */
  place: Place;
}>;

export const plural = (count: number, word: string, many = word.endsWith("y") ? `${word.slice(0, -1)}ies` : `${word}s`) => `${count.toLocaleString("en-GB")} ${count === 1 ? word : many}`;

/** `A, B and C`, or `A, B, C and 8 more`. */
export function names(list: readonly string[], most = 3): string {
  if (list.length <= most) return list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
  return `${list.slice(0, most).join(", ")}, and ${list.length - most} more`;
}

/** The list of children a map shows for a level, and the unit of its items. */
function listOf(geo: Geography, target: Place): Readonly<{ links: readonly Link[]; unit: string }> {
  const { contains } = linksFor(geo, target).links;
  const key = target.level === "nation" ? (contains.regions === undefined ? "authorities" : "regions") : target.level === "region" ? "authorities" : target.level === "authority" ? "wards" : undefined;
  return { links: key === undefined ? [] : (contains[key] ?? []), unit: key === "authorities" ? "local authorities" : (key ?? "") };
}

const LEVEL_NAME: Readonly<Record<string, string>> = { nation: "Nation", region: "Region", authority: "Local authority" };

/** Everything an alternative needs to draw the map of a place; `undefined` for a ward or postcode, which keep their own map. */
export function altInputFor(geo: Geography, target: Place): AltInput | undefined {
  const { wards, postcodes, outlines } = geo;
  if (target.level !== "nation" && target.level !== "region" && target.level !== "authority") return undefined;
  if (outlines === undefined && target.level !== "authority") return undefined;
  const { attribution } = postcodeProvenance(wards, postcodes);
  const { links, unit: itemUnit } = listOf(geo, target);
  const authorityNames = new Map(allAuthorities(geo).map((p) => [p.code, p.name]));
  const regionNames = new Map(allRegions(geo).map((p) => [p.code, p.name]));
  const nationNames = new Map(allNations(geo).map((p) => [p.code, p.name]));
  const wardVintage = `Ward boundaries ${wards.vintage.toString()}`;
  const shapeLevel = target.level === "nation" ? (links[0]?.level === "region" ? "region" : "authority") : "authority";
  const base = { level: target.level, attribution, itemUnit, place: target, title: target.name } as const;
  const words = (n: number, w: string, many?: string) => plural(n, w, many);

  const level = target.level;
  const ground: Ground[] = links.flatMap((link, item): Ground[] => {
    if (level === "authority") {
      const ward = wards.get(WardCode.parse(link.code));
      return ward === undefined ? [] : [{ name: ward.name, outline: wards.outline(ward.code).geometry, href: link.path, item }];
    }
    const shape = outlines?.get(level === "nation" ? shapeLevel : "authority", link.code);
    return shape === undefined ? [] : [{ name: link.name, outline: shape.outline, href: link.path, item }];
  });
  const items = links.map((l): Item => ({ name: l.name, href: l.path, ...(l.count === undefined ? {} : { count: l.count }) }));
  const shape = outlines?.get(level, target.code);
  const ownNames = level === "nation" ? nationNames : level === "region" ? regionNames : authorityNames;
  const sameLevel = outlines === undefined ? [] : outlines.all(level);
  const kin = sameLevel.filter((s) => s.code !== target.code && shape !== undefined && s.parent === shape.parent);
  const siblings = kin.map((s) => ({ name: ownNames.get(s.code) ?? s.code, outline: s.outline, href: pathFor(level, s.code) }));
  const parentShape = shape?.parent === undefined ? undefined : (outlines?.get("region", shape.parent) ?? outlines?.get("nation", shape.parent));
  const parentName = shape?.parent === undefined ? undefined : (regionNames.get(shape.parent) ?? nationNames.get(shape.parent));
  const kinCodes = new Set([target.code, ...kin.map((s) => s.code)]);
  const surroundings = (visible: Bounds): readonly Area[] => {
    if (outlines === undefined) return [];
    const faint = (l: "nation" | "region" | "authority", own: ReadonlyMap<string, string>) => outlines.intersecting(l, visible).filter((s) => !kinCodes.has(s.code) && s.code !== parentShape?.code).map((s) => ({ name: own.get(s.code) ?? s.code, outline: s.outline }));
    if (level === "authority") return faint("authority", authorityNames);
    return level === "region" ? [...faint("region", regionNames), ...faint("nation", nationNames)] : faint("nation", nationNames);
  };
  const kind = level === "authority" ? "wards" : itemUnit;
  return {
    ...base, items, ground, unit: undefined, surroundings, siblings,
    ...(shape === undefined ? {} : { selected: { name: target.name, outline: shape.outline } }),
    ...(parentShape === undefined || parentName === undefined ? {} : { parent: { name: parentName, outline: parentShape.outline } }),
    context: `${LEVEL_NAME[level]} with ${words(items.length, kind === "local authorities" ? "local authority" : kind.replace(/s$/, ""), kind)}`,
    vintage: level === "authority" ? wardVintage : `Boundaries ${outlines?.vintage ?? ""}`,
    name: `Map of ${target.name} and its ${itemUnit}, each a link to its page`,
    description: `${target.name} has ${items.length} ${itemUnit}, each named on the map and a link to its page.`,
  };
}

/** The index map of the nations: England and Wales, each a link. */
export function indexInputFor(geo: Geography): AltInput | undefined {
  const { wards, postcodes, outlines } = geo;
  if (outlines === undefined) return undefined;
  const { attribution } = postcodeProvenance(wards, postcodes);
  const nationPlaces = allNations(geo);
  const ground: Ground[] = outlines.all("nation").flatMap((shape): Ground[] => {
    const place = nationPlaces.find((p) => p.code === shape.code);
    return place === undefined ? [] : [{ name: place.name, outline: shape.outline, href: place.path, item: nationPlaces.indexOf(place) }];
  });
  return {
    level: "nation", attribution, place: nationPlaces[0]!, ground, unit: undefined, surroundings: () => [],
    title: "England and Wales", context: `${plural(nationPlaces.length, "nation")}`, vintage: `Boundaries ${outlines.vintage}`, itemUnit: "nations",
    items: nationPlaces.map((p): Item => ({ name: p.name, href: p.path })),
    name: "Map of England and Wales, each nation a link to its page",
    description: `${nationPlaces.length} nations, each a link to its page.`,
  };
}
