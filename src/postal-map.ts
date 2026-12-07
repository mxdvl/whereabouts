/**
 * Maps of postal places (sector, district, area) from their derived outlines: Output Areas assigned to
 * their majority sector, dissolved to sectors, districts and areas (`pipeline/postal.ts`, GLOSSARY.md
 * "Postal outline"). Same design as the administrative maps (quiet fills, named areas with collision
 * handling, every area a link), except that the sector view may add tiny unlabelled postcode dots.
 * No identity markers or pills. Pure: no I/O, so it runs on Workers.
 *
 * Not yet wired into the pages: the outlines are built from Output Areas that are fetched with the
 * explicit `oa` pipeline step. Until `data/postal/` exists, `place-maps.ts` draws no postal map.
 */
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { pathFor, type Place } from "./places.ts";
import { renderPlaceMap, type AltInput, type Options } from "./place-map/index.ts";
import type { Area, Ground, Item, Outline } from "./place-map/model.ts";

export type PostalLevelName = "sectors" | "districts" | "areas";
/** One decoded outline: `parent` is a sector's district or a district's area. */
export type PostalShape = Readonly<{ code: string; parent?: string; outline: Outline }>;
export type PostalShapes = Readonly<Record<PostalLevelName, readonly PostalShape[]>>;

/** Decode the three `data/postal/*.topo.json` files (as parsed JSON). */
export function decodePostal(files: Readonly<Record<PostalLevelName, unknown>>): PostalShapes {
  const decode = (level: PostalLevelName): readonly PostalShape[] => {
    const topology = files[level] as Topology;
    const collection = feature(topology, topology.objects[level] as never) as unknown as GeoJSON.FeatureCollection<Outline, { code: string; parent?: string }>;
    return collection.features.map((f) => ({ code: f.properties.code, ...(f.properties.parent === undefined ? {} : { parent: f.properties.parent }), outline: f.geometry }));
  };
  return { sectors: decode("sectors"), districts: decode("districts"), areas: decode("areas") };
}

export type PostalMapOptions = Readonly<{
  /** Postcode locations, BNG metres. Drawn only on the sector view, whatever is passed. */
  postcodes?: readonly (readonly [number, number])[];
  attribution: readonly string[];
  /** `2021`: the Output Area vintage. */
  vintage: string;
}>;

const LEVEL_NAME = { area: "Postcode area", district: "Postcode district", sector: "Postcode sector" } as const;
/** A sector is named by its prefix and two dots standing for the unit; the full code is its link's name. */
const nameOf = (level: "sector" | "district" | "area", code: string): string => (level === "sector" ? `${code}··` : code);

/** The input of the map of a postal place, or `undefined` when its outline is unknown. */
export function postalInputFor(shapes: PostalShapes, target: Place, { postcodes = [], attribution, vintage }: PostalMapOptions): AltInput | undefined {
  if (target.level !== "area" && target.level !== "district" && target.level !== "sector") return undefined;
  const level = target.level;
  const own = (level === "sector" ? shapes.sectors : level === "district" ? shapes.districts : shapes.areas).find((s) => s.code === target.code);
  if (own === undefined) return undefined;
  // The subject's children are the areas drawn; a sector, with none, is drawn itself.
  const childShapes = level === "area" ? shapes.districts.filter((s) => s.parent === target.code) : level === "district" ? shapes.sectors.filter((s) => s.parent === target.code) : [];
  const childLevel = level === "area" ? "district" : "sector";
  const ground: Ground[] = childShapes.map((s, item) => ({ name: nameOf(level === "sector" ? "sector" : childLevel, s.code), outline: s.outline, href: pathFor(childLevel, s.code), item }));
  const items: Item[] = ground.map((g) => ({ name: g.name, href: g.href }));
  // Faint neighbours: the subject's siblings (a sector's district-mates, a district's area-mates).
  const siblings: readonly (Area & Readonly<{ href: string }>)[] = (level === "sector" ? shapes.sectors.filter((s) => s.parent === own.parent && s.code !== own.code) : level === "district" ? shapes.districts.filter((s) => s.parent === own.parent && s.code !== own.code) : shapes.areas.filter((s) => s.code !== own.code)).map((s) => ({ name: level === "sector" ? nameOf("sector", s.code) : s.code, outline: s.outline, href: pathFor(level, s.code) }));
  const parentShape = level === "sector" ? shapes.districts.find((s) => s.code === own.parent) : level === "district" ? shapes.areas.find((s) => s.code === own.parent) : undefined;
  const unit = level === "area" ? "postcode districts" : "postcode sectors";
  return {
    level, attribution, place: target, title: `${LEVEL_NAME[level]} ${target.code}`, vintage: `Output Area boundaries ${vintage}`,
    context: level === "sector" ? "Approximate shape, built from Output Areas" : `${childShapes.length.toLocaleString("en-GB")} ${unit}, approximate shapes built from Output Areas`,
    itemUnit: unit, items, ground, unit: undefined, surroundings: () => [], siblings,
    selected: { name: level === "sector" ? nameOf("sector", own.code) : own.code, outline: own.outline },
    ...(parentShape === undefined ? {} : { parent: { name: parentShape.code, outline: parentShape.outline } }),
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
