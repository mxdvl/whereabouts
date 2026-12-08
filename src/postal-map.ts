/**
 * Maps of postal places (sector, district, area) from their derived outlines: Output Areas assigned to
 * their majority sector, dissolved to sectors, districts and areas (`pipeline/postal.ts`, GLOSSARY.md
 * "Postal outline"). Same design as the administrative maps (quiet fills, named areas with collision
 * handling, every area a link), except that the sector view may add tiny unlabelled postcode dots.
 * No identity markers or pills. Pure: no I/O, so it runs on Workers.
 *
 * The outlines are built from Output Areas that are fetched with the explicit `oa` pipeline step. Until
 * `data/postal.*` exists, `place-maps.ts` draws no postal map.
 */
import { decodeGeometry, slim, type Packed } from "./arcs.ts";
import { pathFor, type Place } from "./places.ts";
import { renderPlaceMap, type AltInput, type Options } from "./place-map/index.ts";
import type { Area, Ground, Item, Outline } from "./place-map/model.ts";

export type PostalLevelName = "sectors" | "districts" | "areas";
/** One decoded outline: `parent` is a sector's district or a district's area. */
export type PostalShape = Readonly<{ code: string; parent?: string; outline: Outline }>;
/** The detail tier of the map of a place of each level (see `params.tiers` in pipeline/postal.ts): everything on a map is drawn at it. */
export const POSTAL_TIER_OF = { area: 0, district: 1, sector: 2 } as const;

/** The shapes of the one postal topology at a tier; an outline is decoded each time it is read. */
export type PostalShapes = Readonly<{
  /** Every shape of a level, in file order. */
  all: (level: PostalLevelName, tier: number) => readonly PostalShape[];
  get: (level: PostalLevelName, code: string, tier: number) => PostalShape | undefined;
  /** The shapes of a level whose parent is `parent` (a district's sectors, an area's districts). */
  within: (level: PostalLevelName, parent: string, tier: number) => readonly PostalShape[];
  /** England and Wales as the Output Areas see it: the union of every area. */
  land: (tier: number) => Outline;
}>;

const OBJECTS = ["sectors", "districts", "areas", "land"] as const;

/**
 * The packed `data/postal` topology (`src/arcs.ts`; or a function that opens it on demand). A shape's `outline` is decoded each time it is
 * read, from the packed arcs, so nothing but the codes is held: a map reads a few dozen outlines of ~34,000.
 */
export function decodePostal(file: Packed | (() => Packed)): PostalShapes {
  const source = typeof file === "function" ? file() : file;
  const properties = Object.fromEntries(OBJECTS.map((name) => [name, source.head.objects[name]!.geometries.map((g) => g.properties as { code: string; parent?: string })]));
  const packed = slim(source, OBJECTS); // the rest of the head can go: it is held by no one
  const lands = new Map<number, Outline>();
  const decoded = new Map<string, Readonly<{ shapes: readonly PostalShape[]; byCode: ReadonlyMap<string, PostalShape>; byParent: ReadonlyMap<string, readonly PostalShape[]> }>>();
  const level = (name: PostalLevelName, tier: number) => {
    const key = `${name}:${tier}`;
    const known = decoded.get(key);
    if (known !== undefined) return known;
    const shapes = packed.head.objects[name]!.geometries.map((g, i): PostalShape => {
      const { code, parent } = properties[name]![i]!;
      return { code, ...(parent === undefined ? {} : { parent }), get outline() { return decodeGeometry(packed, g, tier); } };
    });
    const made = { shapes, byCode: new Map(shapes.map((s) => [s.code, s])), byParent: Map.groupBy(shapes.filter((s) => s.parent !== undefined), (s) => s.parent!) };
    decoded.set(key, made);
    return made;
  };
  return {
    all: (name, tier) => level(name, tier).shapes,
    get: (name, code, tier) => level(name, tier).byCode.get(code),
    within: (name, parent, tier) => level(name, tier).byParent.get(parent) ?? [],
    // The land is the same for every map of a tier, and large: decoded once.
    land: (tier) => lands.get(tier) ?? lands.set(tier, decodeGeometry(packed, packed.head.objects["land"]!.geometries[0]!, tier)).get(tier)!,
  };
}

export type PostalMapOptions = Readonly<{
  /** Postcode locations, BNG metres. Drawn only on the sector view, whatever is passed. */
  postcodes?: readonly (readonly [number, number])[];
  attribution: readonly string[];
  /** `2021`: the Output Area vintage. */
  vintage: string;
}>;

const OBJECT_OF = { area: "areas", district: "districts", sector: "sectors" } as const;
const LEVEL_NAME = { area: "Postcode area", district: "Postcode district", sector: "Postcode sector" } as const;
/** A sector is named by its prefix and two dots standing for the unit; the full code is its link's name. */
const nameOf = (level: "sector" | "district" | "area", code: string): string => (level === "sector" ? `${code}··` : code);

/** The input of the map of a postal place, or `undefined` when its outline is unknown. Every level and the land are drawn at the one tier of the map. */
export function postalInputFor(shapes: PostalShapes, target: Place, { postcodes = [], attribution, vintage }: PostalMapOptions): AltInput | undefined {
  if (target.level !== "area" && target.level !== "district" && target.level !== "sector") return undefined;
  const level = target.level;
  const tier = POSTAL_TIER_OF[level];
  const own = shapes.get(OBJECT_OF[level], target.code, tier);
  if (own === undefined) return undefined;
  // The subject's children are the areas drawn; a sector, with none, is drawn itself.
  const childLevel = level === "area" ? "district" : "sector";
  const childShapes = level === "sector" ? [] : shapes.within(OBJECT_OF[childLevel], target.code, tier);
  const ground: Ground[] = childShapes.map((s, item) => ({ name: nameOf(childLevel, s.code), outline: s.outline, href: pathFor(childLevel, s.code), item, shape: { level: childLevel, tier, code: s.code } }));
  const items: Item[] = ground.map((g) => ({ name: g.name, href: g.href }));
  // Faint neighbours: the subject's siblings (a sector's district-mates, a district's area-mates).
  const siblings: readonly (Area & Readonly<{ href: string }>)[] = (own.parent === undefined ? shapes.all(OBJECT_OF[level], tier) : shapes.within(OBJECT_OF[level], own.parent, tier)).filter((s) => s.code !== own.code).map((s) => ({ name: nameOf(level, s.code), outline: s.outline, href: pathFor(level, s.code), shape: { level, tier, code: s.code } }));
  const parentLevel = level === "sector" ? "district" : level === "district" ? "area" : undefined;
  const parentShape = own.parent === undefined || parentLevel === undefined ? undefined : shapes.get(OBJECT_OF[parentLevel], own.parent, tier);
  const unit = level === "area" ? "postcode districts" : "postcode sectors";
  return {
    level, attribution, place: target, title: `${LEVEL_NAME[level]} ${target.code}`, vintage: `Output Area boundaries ${vintage}`,
    context: level === "sector" ? "Approximate shape, built from Output Areas" : `${childShapes.length.toLocaleString("en-GB")} ${unit}, approximate shapes built from Output Areas`,
    itemUnit: unit, items, ground, unit: undefined, others: () => [], siblings,
    land: [shapes.land(tier)], landTier: tier, landCode: "postal",
    selected: { name: nameOf(level, own.code), outline: own.outline, shape: { level, tier, code: own.code } },
    ...(parentShape === undefined || parentLevel === undefined ? {} : { parent: { name: parentShape.code, outline: parentShape.outline, shape: { level: parentLevel, tier, code: parentShape.code } } }),
    ...(level === "sector" && postcodes.length > 0 ? { dots: postcodes } : {}),
    name: `Map of ${LEVEL_NAME[level].toLowerCase()} ${target.code}${level === "sector" ? "" : ` and its ${unit}, each a link to its page`}`,
    description: `An approximate shape of ${LEVEL_NAME[level].toLowerCase()} ${target.code}: Royal Mail publishes no boundary, so it is built from Output Areas.${level === "sector" && postcodes.length > 0 ? " Tiny dots show where its postcodes are." : ""}`,
  };
}

/** The SVG of a postal place's map, or `undefined` when its outline is unknown. */
export function postalMapSvg(shapes: PostalShapes, target: Place, options: PostalMapOptions, render: Options = {}): string | undefined {
  const input = postalInputFor(shapes, target, options);
  return input === undefined ? undefined : renderPlaceMap(input, render);
}
