/**
 * The map of a place, for its page and its PNG: what each level shows (GitHub issue 37) and the
 * pure functions that find the postcodes and wards behind it. No I/O, so it runs on Workers.
 *
 *   nation     its regions (England) or authorities (Wales), each a link; the other nation faint
 *   region     its authorities as links, neighbouring regions faint
 *   authority  its wards as links, neighbouring authorities faint
 *   area       authorities shaded by how many of its postcodes fall in them, a linked dot per district
 *   district   wards shaded by postcode count, postcode dots coloured by sector, a key to the sectors
 *   sector     its postcodes as linked dots over the wards they fall in
 *
 * Postcode areas, districts and sectors have no official boundary: no map draws one. The caption
 * under such a map says so, and says how many dots are shown when there are more postcodes than fit.
 */
import { toBng } from "./bng.ts";
import type { Dot, DotGroup, CountedArea, KeyEntry, PlacesMapInput } from "./render-places.ts";
import { renderAreasMap } from "./render-places.ts";
import { WardCode } from "./codes.ts";
import { figure } from "./pages.ts";
import { html, type Html } from "./html.ts";
import { authorities as allAuthorities, nations as allNations, pathFor, postcodesIn, regions as allRegions, type Geography, type Place } from "./places.ts";
import { postcodeProvenance } from "./queries.ts";
import type { PostcodeRecord } from "./postcode.ts";
import type { Bounds } from "./wards.ts";

/** Dots drawn on a district or area map; more postcodes than this are sampled evenly. */
export const MAX_DOTS = 2000;
/** Dots that are each a link (a sector's postcodes): as many as a sector page lists. */
export const MAX_LINKED_DOTS = 300;

export type PlaceMap = Readonly<{
  svg: string;
  /** The accessible name of the map. */
  name: string;
  /** One sentence under the map when it shows postcodes instead of a boundary. */
  caption?: string;
}>;

export type MapOptions = Readonly<{ embedded?: boolean }>;

/** Every `cap`-th item at even spacing, always the first: deterministic, and spread over the whole list. */
export function sampleEvenly<T>(items: readonly T[], cap: number): readonly T[] {
  if (items.length <= cap) return items;
  return Array.from({ length: cap }, (_, i) => items[Math.floor((i * items.length) / cap)]!);
}

/** The postcodes whose ward is this one, sorted. Reads the files of the areas the ward's postcodes fall in. */
export function postcodesInWard(geo: Geography, ward: string): readonly PostcodeRecord[] {
  const code = WardCode.safeParse(ward);
  if (!code.success) return [];
  return [...geo.postcodes.wardAreas(code.data).keys()].toSorted().flatMap((area) => geo.postcodes.inArea(area).filter((r) => r.ward === code.data));
}

/** How many postcodes fall in each ward. */
export function countByWard(records: readonly PostcodeRecord[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { ward } of records) counts.set(ward, (counts.get(ward) ?? 0) + 1);
  return counts;
}

const sectorOf = (postcode: string): string => postcode.slice(0, -2);
const districtOf = (postcode: string): string => postcode.slice(0, postcode.indexOf(" "));

type Box = { minE: number; minN: number; maxE: number; maxN: number };
const EMPTY: Box = { minE: Infinity, minN: Infinity, maxE: -Infinity, maxN: -Infinity };
const grow = (b: Box, [e, nn]: readonly [number, number]): Box => ({ minE: Math.min(b.minE, e), minN: Math.min(b.minN, nn), maxE: Math.max(b.maxE, e), maxN: Math.max(b.maxN, nn) });
const unite = (a: Box, b: Box): Box => ({ minE: Math.min(a.minE, b.minE), minN: Math.min(a.minN, b.minN), maxE: Math.max(a.maxE, b.maxE), maxN: Math.max(a.maxN, b.maxN) });
/** A box with air round it, so dots do not sit on the edge. */
const padded = (b: Box, by = 0.08): Bounds => {
  const dE = Math.max((b.maxE - b.minE) * by, 100), dN = Math.max((b.maxN - b.minN) * by, 100);
  return { minE: b.minE - dE, maxE: b.maxE + dE, minN: b.minN - dN, maxN: b.maxN + dN };
};
const outlineBox = (outline: GeoJSON.Polygon | GeoJSON.MultiPolygon): Box => {
  let box = EMPTY;
  for (const polygon of outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates) for (const [e, nn] of polygon[0]!) box = grow(box, [e!, nn!]);
  return box;
};

const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? word : many}`;
const AUTHORITIES = ["local authority", "local authorities"] as const;

function dotsOf(records: readonly PostcodeRecord[], cap: number, linked: boolean): Readonly<{ groups: readonly DotGroup[]; shown: number; box: Box }> {
  const shown = sampleEvenly(records, cap);
  const bySector = new Map<number, Dot[]>();
  let box = EMPTY;
  for (const r of shown) {
    const position = toBng(r.latitude, r.longitude);
    box = grow(box, position);
    const colour = Number(sectorOf(r.postcode).slice(-1));
    (bySector.get(colour) ?? bySector.set(colour, []).get(colour)!).push(linked ? { position, name: r.postcode, href: pathFor("postcode", r.postcode) } : { position });
  }
  return { groups: [...bySector].toSorted(([a], [b]) => a - b).map(([colour, dots]) => ({ colour, dots })), shown: shown.length, box };
}

const sectorKey = (records: readonly PostcodeRecord[]): readonly KeyEntry[] =>
  [...new Set(records.map((r) => sectorOf(r.postcode)))].toSorted((a, b) => a.localeCompare(b, "en", { numeric: true })).map((sector) => ({ colour: Number(sector.slice(-1)), label: sector, href: pathFor("sector", sector) }));

/** What a map says about how many postcodes it draws. */
const cappedNote = (shown: number, total: number) => (shown < total ? ` It shows ${shown.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} postcodes, spread evenly.` : "");

/** The map of a place and what to say under it, or `undefined` when the level has none (a ward and a postcode already have theirs). */
export function placeMapFor(geo: Geography, target: Place, { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  const { wards, postcodes, outlines } = geo;
  const { attribution } = postcodeProvenance(wards, postcodes);
  const base = { attribution, embedded } as const;
  const authorityNames = new Map(allAuthorities(geo).map((p) => [p.code, p.name]));
  const regionNames = new Map(allRegions(geo).map((p) => [p.code, p.name]));
  const nationNames = new Map(allNations(geo).map((p) => [p.code, p.name]));
  const authorityArea = (code: string, shape: { outline: GeoJSON.Polygon | GeoJSON.MultiPolygon }, extra: Partial<CountedArea> = {}): CountedArea => ({ name: authorityNames.get(code) ?? code, outline: shape.outline, href: pathFor("authority", code), ...extra });
  const render = (input: Omit<PlacesMapInput, "attribution" | "embedded">, name: string, caption?: string): PlaceMap => ({ svg: renderAreasMap({ ...base, ...input }), name, ...(caption === undefined ? {} : { caption }) });
  const contextWards = (shown: ReadonlySet<string>) => (visible: Bounds) => wards.intersecting(visible).filter((w) => !shown.has(w.code)).map((w) => ({ name: w.name, outline: wards.outline(w.code).geometry }));

  switch (target.level) {
    case "nation": {
      if (outlines === undefined) return undefined;
      const regionShapes = outlines.all("region").filter((s) => s.parent === target.code);
      const children = regionShapes.length > 0
        ? regionShapes.map((s): CountedArea => ({ name: regionNames.get(s.code) ?? s.code, outline: s.outline, href: pathFor("region", s.code) }))
        : outlines.all("authority").filter((s) => s.parent === target.code).map((s) => authorityArea(s.code, s));
      const others = outlines.all("nation").filter((s) => s.code !== target.code).map((s) => ({ name: nationNames.get(s.code) ?? s.code, outline: s.outline }));
      return render({ title: target.name, subtitle: `${regionShapes.length > 0 ? plural(children.length, "region") : plural(children.length, ...AUTHORITIES)} · boundaries ${outlines.vintage}`, areas: children, context: others },
        `Map of ${target.name} with its ${regionShapes.length > 0 ? "regions" : "local authorities"}, each a link to its page`);
    }
    case "region": {
      if (outlines === undefined) return undefined;
      const children = outlines.all("authority").filter((s) => s.parent === target.code);
      const near = (visible: Bounds) => [
        ...outlines.intersecting("region", visible).filter((s) => s.code !== target.code).map((s) => ({ name: regionNames.get(s.code) ?? s.code, outline: s.outline })),
        ...outlines.intersecting("nation", visible).filter((s) => s.code[0] !== target.code[0]).map((s) => ({ name: nationNames.get(s.code) ?? s.code, outline: s.outline })),
      ];
      return render({ title: target.name, subtitle: `${plural(children.length, ...AUTHORITIES)} · boundaries ${outlines.vintage}`, areas: children.map((s) => authorityArea(s.code, s)), context: near },
        `Map of ${target.name} with its local authorities, each a link to its page`);
    }
    case "authority": {
      const members = wards.wards.filter((w) => w.lad === target.code);
      if (members.length === 0) return undefined;
      const near = outlines === undefined ? undefined : (visible: Bounds) => outlines.intersecting("authority", visible).filter((s) => s.code !== target.code).map((s) => ({ name: authorityNames.get(s.code) ?? s.code, outline: s.outline }));
      return render({ title: target.name, subtitle: `${plural(members.length, "ward")} · boundaries ${wards.vintage.toString()}`, areas: members.map((w) => ({ name: w.name, outline: wards.outline(w.code).geometry, href: pathFor("ward", w.code) })), ...(near === undefined ? {} : { context: near }) },
        `Map of ${target.name} with its ${members.length} wards, each a link to its page`);
    }
    case "area": {
      if (outlines === undefined) return undefined;
      const records = postcodesIn(geo, target);
      const byAuthority = new Map<string, number>();
      for (const [ward, count] of countByWard(records)) {
        const lad = wards.get(WardCode.parse(ward))?.lad;
        if (lad !== undefined) byAuthority.set(lad, (byAuthority.get(lad) ?? 0) + count);
      }
      const areas = [...byAuthority].toSorted(([a], [b]) => a.localeCompare(b, "en")).flatMap(([lad, count]) => {
        const shape = outlines.get("authority", lad);
        return shape === undefined ? [] : [authorityArea(lad, shape, { count })];
      });
      const sums = new Map<string, { lat: number; lon: number; n: number }>();
      for (const r of records) {
        const d = districtOf(r.postcode);
        const sum = sums.get(d) ?? sums.set(d, { lat: 0, lon: 0, n: 0 }).get(d)!;
        sum.lat += r.latitude; sum.lon += r.longitude; sum.n++;
      }
      const districts: Dot[] = [...sums].toSorted(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([code, s]) => ({ position: toBng(s.lat / s.n, s.lon / s.n), name: `Postcode district ${code}`, href: pathFor("district", code), label: code }));
      const box = districts.reduce((b, d) => grow(b, d.position), areas.reduce((b, a) => unite(b, outlineBox(a.outline)), EMPTY));
      const near = (visible: Bounds) => outlines.intersecting("authority", visible).filter((s) => !byAuthority.has(s.code)).map((s) => ({ name: authorityNames.get(s.code) ?? s.code, outline: s.outline }));
      return render(
        { title: `Postcode area ${target.code}`, subtitle: `${plural(records.length, "postcode")} · authorities shaded, a dot for each district`, areas, shading: { unit: "postcodes", areaUnit: "local authorities" }, dots: [{ colour: 0, dots: districts }], context: near, fit: padded(box, 0.04) },
        `Map of the local authorities that postcode area ${target.code} falls in, shaded by how many of its postcodes they hold, with a dot for each of its districts`,
        `A postcode area has no official boundary, so none is drawn: each local authority is shaded by how many of the area's postcodes fall in it, and each dot is a district, at the average position of its postcodes.`,
      );
    }
    case "district":
    case "sector": {
      const records = postcodesIn(geo, target);
      if (records.length === 0) return undefined;
      const counts = countByWard(records);
      const shown = new Set(counts.keys());
      const isSector = target.level === "sector";
      const { groups, shown: drawn, box } = dotsOf(records, isSector ? MAX_LINKED_DOTS : MAX_DOTS, isSector);
      const areas: CountedArea[] = [...counts].toSorted(([a], [b]) => a.localeCompare(b, "en")).flatMap(([code, count]) => {
        const ward = wards.get(WardCode.parse(code));
        if (ward === undefined) return [];
        return [{ name: ward.name, outline: wards.outline(ward.code).geometry, href: pathFor("ward", code), ...(isSector ? { tone: "plain" as const } : { count }) }];
      });
      const what = isSector ? "sector" : "district";
      const first = `A postcode ${what} has no official boundary, so none is drawn: ${isSector ? "each dot is a postcode in it, over the wards they fall in." : "each dot is a postcode, coloured by its sector, and each ward is shaded by how many of the district's postcodes fall in it."}`;
      return render(
        {
          title: `Postcode ${what} ${target.code}`,
          subtitle: `${plural(records.length, "postcode")} · wards ${wards.vintage.toString()}`,
          areas,
          ...(isSector ? {} : { shading: { unit: "postcodes", areaUnit: "wards" } }),
          dots: groups,
          ...(isSector ? {} : { key: sectorKey(records) }),
          context: contextWards(shown),
          fit: padded(box),
        },
        `Map of the ${isSector ? "postcodes" : "wards and postcodes"} of postcode ${what} ${target.code}, each place a link to its page`,
        `${first}${cappedNote(drawn, records.length)}`,
      );
    }
    default:
      return undefined;
  }
}

/** The map for a page: the figure, with its caption when it has one. `undefined` for levels that show no extra map. */
export function placeMap(geo: Geography, target: Place): Html | undefined {
  const map = placeMapFor(geo, target, { embedded: true });
  if (map === undefined) return undefined;
  return html`${figure(map.svg, map.name)}${map.caption === undefined ? "" : html`<p class="caption">${map.caption}</p>`}`;
}

/** The map of the nations index: England and Wales, each a link. */
export function nationsMap(geo: Geography, { embedded = false }: MapOptions = {}): PlaceMap | undefined {
  const { outlines, wards, postcodes } = geo;
  if (outlines === undefined) return undefined;
  const names = new Map(allNations(geo).map((p) => [p.code, p.name]));
  const areas = outlines.all("nation").map((s): CountedArea => ({ name: names.get(s.code) ?? s.code, outline: s.outline, href: pathFor("nation", s.code) }));
  return { svg: renderAreasMap({ title: "England and Wales", subtitle: `boundaries ${outlines.vintage}`, attribution: postcodeProvenance(wards, postcodes).attribution, embedded, areas }), name: "Map of England and Wales, each nation a link to its page" };
}

/** `nationsMap` for a page. */
export function nationsMapHtml(geo: Geography): Html | undefined {
  const map = nationsMap(geo, { embedded: true });
  return map === undefined ? undefined : figure(map.svg, map.name);
}
