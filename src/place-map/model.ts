/**
 * What the administrative place map draws, built once from the geography: the list the page shows
 * (`items`), the real boundaries underneath (`ground`) and the faint surroundings. Pure: no I/O, so it
 * runs on Workers like the rest. See GitHub issue 37 and pull request 38.
 */
import { WardCode } from "../codes.ts";
import { authorities as allAuthorities, linksFor, pathFor, nations as allNations, regions as allRegions, type Geography, type Link, type Place, type ShapedGeography } from "../places.ts";
import { TIER_OF, type Outlines } from "../outlines.ts";
import type { Ward } from "../ward.ts";
import type { WardShapes } from "../ward-shapes.ts";
import type { Bounds } from "../wards.ts";

export type Outline = GeoJSON.Polygon | GeoJSON.MultiPolygon;
/** Which shared sprite shape draws it (`place-map/sprites.ts`): its level, the detail tier of the map and its code. */
export type ShapeId = Readonly<{ level: "nation" | "region" | "authority" | "ward" | "area" | "district" | "sector" | "land"; tier: number; code: string }>;
export type Area = Readonly<{ name: string; outline: Outline; shape?: ShapeId }>;
/** A place drawn as a link. */
export type Linked = Area & Readonly<{ href: string }>;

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
  siblings?: readonly Linked[];
  /** Every other place in view (not selected, parent or sibling), of the selected place's level: the plain background with the same edge, each a link. */
  others: (visible: Bounds) => readonly Linked[];
  /** England and Wales as land, at the map's tier: outside it is the sea colour. Absent when the map has no outlines. */
  land?: readonly Outline[];
  /** The tier of `land`, to name its sprite. */
  landTier?: number;
  /** The code of the land's sprite when it is not the administrative land: `postal`, the union of the Output Areas. */
  landCode?: string;
  /** Places that decide how much the map shows besides the selected place and its children (a ward's neighbours). */
  near?: readonly Area[];
  /** A point to mark, such as a postcode, in BNG metres. */
  marker?: Readonly<{ label: string; position: readonly [number, number] }>;
  /** The accessible name and a description of the map. */
  name: string;
  description: string;
  /** The place the map is about, to say where we are in a caption. */
  place?: Place;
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

const attributionOf = (geo: Pick<Geography, "wards" | "postcodes">) => [...new Set([...geo.wards.attribution, ...geo.postcodes.attribution])];

/** The tier of the maps whose places (their children) are of a level: everything on a map is drawn at it. */
/** England and Wales at a tier, as the land the sea colour surrounds. */
const landAt = (outlines: Outlines | undefined, tier: number) => (outlines === undefined ? {} : { land: outlines.all("nation", tier).map((s) => s.outline), landTier: tier });

const tierOf = (level: "nation" | "region" | "authority" | "ward") => TIER_OF[level];

/** Everything an alternative needs to draw the map of a place; `undefined` for a ward or postcode, which keep their own map. */
export function altInputFor(geo: ShapedGeography, target: Place): AltInput | undefined {
  const { wards, outlines } = geo;
  if (target.level !== "nation" && target.level !== "region" && target.level !== "authority") return undefined;
  if (outlines === undefined && target.level !== "authority") return undefined;
  const attribution = attributionOf(geo);
  const { links, unit: itemUnit } = listOf(geo, target);
  const authorityNames = new Map(allAuthorities(geo).map((p) => [p.code, p.name]));
  const regionNames = new Map(allRegions(geo).map((p) => [p.code, p.name]));
  const nationNames = new Map(allNations(geo).map((p) => [p.code, p.name]));
  const wardVintage = `Ward boundaries ${wards.vintage.toString()}`;
  const level = target.level;
  const childLevel = level === "authority" ? "ward" : level === "region" ? "authority" : links[0]?.level === "region" ? "region" : "authority";
  // One tier for the whole map: that of its children, so the selected boundary is the outer edge of them.
  const tier = tierOf(childLevel);
  const base = { level, attribution, itemUnit, place: target, title: target.name } as const;
  const words = (n: number, w: string, many?: string) => plural(n, w, many);

  const ground: Ground[] = links.flatMap((link, item): Ground[] => {
    if (level === "authority") {
      const ward = wards.get(WardCode.parse(link.code));
      return ward === undefined ? [] : [{ name: ward.name, outline: wards.outline(ward.code, tier).geometry, href: link.path, item, shape: { level: "ward", tier, code: ward.code } }];
    }
    const shape = outlines?.get(childLevel as "region" | "authority", link.code, tier);
    return shape === undefined ? [] : [{ name: link.name, outline: shape.outline, href: link.path, item, shape: { level: childLevel as "region" | "authority", tier, code: shape.code } }];
  });
  const items = links.map((l): Item => ({ name: l.name, href: l.path, ...(l.count === undefined ? {} : { count: l.count }) }));
  const shape = outlines?.get(level, target.code, tier);
  const names = level === "nation" ? nationNames : level === "region" ? regionNames : authorityNames;
  const kin = (outlines?.all(level, tier) ?? []).filter((s) => s.code !== target.code && shape !== undefined && s.parent === shape.parent);
  const siblings = kin.map((s): Linked => ({ name: names.get(s.code) ?? s.code, outline: s.outline, href: pathFor(level, s.code), shape: { level, tier, code: s.code } }));
  const parentLevel = shape?.parent === undefined ? undefined : regionNames.has(shape.parent) ? "region" : "nation";
  const parentShape = shape?.parent === undefined || parentLevel === undefined ? undefined : outlines?.get(parentLevel, shape.parent, tier);
  const parentName = shape?.parent === undefined ? undefined : (regionNames.get(shape.parent) ?? nationNames.get(shape.parent));
  const set = new Set([target.code, ...kin.map((s) => s.code), ...(parentShape === undefined ? [] : [parentShape.code])]);
  // Every other place in view of the selected place's level, whatever its parent; a region has the other nation (Wales) beside it.
  const others = (visible: Bounds): readonly Linked[] => {
    if (outlines === undefined) return [];
    const of = (l: "nation" | "region" | "authority", own: ReadonlyMap<string, string>) => outlines.intersecting(l, visible, tier).filter((s) => !set.has(s.code)).map((s): Linked => ({ name: own.get(s.code) ?? s.code, outline: s.outline, href: pathFor(l, s.code), shape: { level: l, tier, code: s.code } }));
    return level === "authority" ? of("authority", authorityNames) : level === "region" ? of("nation", nationNames) : [];
  };
  const kind = level === "authority" ? "wards" : itemUnit;
  return {
    ...base, items, ground, unit: undefined, others, siblings, ...landAt(outlines, tier),
    ...(shape === undefined ? {} : { selected: { name: target.name, outline: shape.outline, shape: { level, tier, code: shape.code } } }),
    ...(parentShape === undefined || parentName === undefined || parentLevel === undefined ? {} : { parent: { name: parentName, outline: parentShape.outline, shape: { level: parentLevel, tier, code: parentShape.code } } }),
    context: `${LEVEL_NAME[level]} with ${words(items.length, kind === "local authorities" ? "local authority" : kind.replace(/s$/, ""), kind)}`,
    vintage: level === "authority" ? wardVintage : `Boundaries ${outlines?.vintage ?? ""}`,
    name: `Map of ${target.name} and its ${itemUnit}, each a link to its page`,
    description: `${target.name} has ${items.length} ${itemUnit}, each named on the map and a link to its page.`,
  };
}

/** The map of a ward: the ward selected, the other wards of its authority as siblings, the authority as its parent, every other ward in view as the plain ground. All at the ward tier. */
export function wardInputFor(
  geo: Readonly<{ wards: WardShapes; outlines: Outlines | undefined }>,
  ward: Ward,
  { title, context, vintage, attribution, marker }: Readonly<{ title: string; context: string; vintage: string; attribution: readonly string[]; marker?: AltInput["marker"] }>,
): AltInput {
  const { wards, outlines } = geo;
  const tier = tierOf("ward");
  const area = (w: Ward): Linked => ({ name: w.name, outline: wards.outline(w.code, tier).geometry, href: pathFor("ward", w.code), shape: { level: "ward", tier, code: w.code } });
  const siblings = wards.wards.filter((w) => w.lad === ward.lad && w.code !== ward.code).map(area);
  const shape = outlines?.get("authority", ward.lad, tier);
  const set = new Set<string>([ward.code, ...wards.wards.filter((w) => w.lad === ward.lad).map((w) => w.code)]);
  const near = ward.neighbours.map((code) => wards.get(code)).filter((w) => w !== undefined).map(area);
  return {
    level: "ward", attribution, title, context, vintage, itemUnit: "wards", items: [], unit: undefined, ground: [],
    selected: { name: ward.name, outline: wards.outline(ward.code, tier).geometry, shape: { level: "ward", tier, code: ward.code } },
    ...(shape === undefined ? {} : { parent: { name: ward.ladName, outline: shape.outline, shape: { level: "authority", tier, code: ward.lad } } }),
    siblings, near, others: (visible) => wards.intersecting(visible).filter((w) => !set.has(w.code)).map(area), ...landAt(outlines, tier),
    ...(marker === undefined ? {} : { marker }),
    name: `Map of ${ward.name} and the wards around it, each a link to its page`,
    description: `${ward.name}, ${ward.ladName}, with the other wards of its authority and the wards around it, each a link to its page.`,
  };
}

/** The index map of the nations: England and Wales, each a link. */
export function indexInputFor(geo: Geography): AltInput | undefined {
  const { outlines } = geo;
  if (outlines === undefined) return undefined;
  const attribution = attributionOf(geo);
  const nationPlaces = allNations(geo);
  const tier = tierOf("nation");
  const ground: Ground[] = outlines.all("nation", tier).flatMap((shape): Ground[] => {
    const place = nationPlaces.find((p) => p.code === shape.code);
    return place === undefined ? [] : [{ name: place.name, outline: shape.outline, href: place.path, item: nationPlaces.indexOf(place), shape: { level: "nation", tier, code: shape.code } }];
  });
  return {
    level: "nation", attribution, place: nationPlaces[0]!, ground, unit: undefined, others: () => [], ...landAt(outlines, tier),
    title: "England and Wales", context: `${plural(nationPlaces.length, "nation")}`, vintage: `Boundaries ${outlines.vintage}`, itemUnit: "nations",
    items: nationPlaces.map((p): Item => ({ name: p.name, href: p.path })),
    name: "Map of England and Wales, each nation a link to its page",
    description: `${nationPlaces.length} nations, each a link to its page.`,
  };
}
