/** The two plain-HTML place ladders: administrative and postal. */
import { WardCode } from "../codes.ts";
import { linksFor, placeAt, postcodesIn, type Geography, type Level, type Link, type Place } from "../places.ts";

export type Slice = "administrative" | "postal";
export const ADMINISTRATIVE = ["nation", "region", "authority", "ward"] as const;
export const sliceOf = (level: Level): Slice => ((ADMINISTRATIVE as readonly Level[]).includes(level) ? "administrative" : "postal");

export type Node = Readonly<{ place: Place; text: string; count?: number; unit?: string; children: readonly Node[] }>;
export type Ladder = Readonly<{
  slice: Slice;
  /** Direct descendants in the subject's slice; the page heading is the subject, never a tree heading. */
  children: readonly Node[];
  childrenLevel?: Level;
  /** A capped postcode list stays useful without making a huge HTML tree. */
  showing?: Readonly<{ shown: number; total: number }>;
  related?: Readonly<{ title: "Related postcodes" | "Related administrative areas"; tree: readonly Node[] }>;
}>;

/** A sector is displayed as its prefix plus two dots standing for the unit suffix. */
export const textOf = (place: Pick<Place, "level" | "name">): string => (place.level === "sector" ? `${place.name}··` : place.name);
const node = (place: Place, extra: Partial<Omit<Node, "place" | "text">> = {}): Node => ({ place, text: textOf(place), children: [], ...extra });
const fromLink = (link: Link, children: readonly Node[] = []): Node => node(link, { children, ...(link.count === undefined ? {} : { count: link.count, unit: link.unit }) });
const areaOf = (code: string) => /^[A-Z]+/.exec(code)![0];
const districtOf = (code: string) => code.slice(0, code.indexOf(" "));

function postalTree(geo: Geography, target: Place): readonly Node[] {
  const records =
    target.level === "ward"
      ? [...geo.postcodes.wardAreas(WardCode.parse(target.code)).keys()].flatMap((area) => geo.postcodes.inArea(area).filter((r) => r.ward === target.code))
      : (() => {
          const wards = [...geo.wards.wards].filter((w) => w.lad === target.code).map((w) => w.code);
          return [...geo.postcodes.areas].flatMap((area) => geo.postcodes.inArea(area).filter((r) => wards.includes(r.ward)));
        })();
  const sectors = new Map<string, number>();
  for (const r of records) {
    const code = r.postcode.slice(0, -2);
    sectors.set(code, (sectors.get(code) ?? 0) + 1);
  }
  const districts = new Map<string, Map<string, number>>();
  for (const [sector, count] of sectors) {
    const district = districtOf(sector);
    const list = districts.get(district) ?? districts.set(district, new Map()).get(district)!;
    list.set(sector, count);
  }
  const areas = new Map<string, Map<string, Map<string, number>>>();
  for (const [district, children] of districts) {
    const area = areaOf(district);
    (areas.get(area) ?? areas.set(area, new Map()).get(area)!).set(district, children);
  }
  return [...areas]
    .toSorted(([a], [b]) => a.localeCompare(b, "en"))
    .map(([area, ds]) =>
      node(placeAt(geo, "area", area)!, {
        count: [...ds.values()].flatMap((s) => [...s.values()]).reduce((a, b) => a + b, 0),
        unit: "postcodes",
        children: [...ds]
          .toSorted(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
          .map(([district, ss]) =>
            node(placeAt(geo, "district", district)!, {
              count: [...ss.values()].reduce((a, b) => a + b, 0),
              unit: "postcodes",
              children: [...ss].toSorted(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([sector, count]) => node(placeAt(geo, "sector", sector)!, { count, unit: "postcodes" })),
            }),
          ),
      }),
    );
}

function administrativeTree(geo: Geography, target: Place): readonly Node[] {
  const records = postcodesIn(geo, target);
  const wardCounts = new Map<string, number>();
  for (const r of records) wardCounts.set(r.ward, (wardCounts.get(r.ward) ?? 0) + 1);
  const authorities = new Map<string, Map<string, number>>();
  for (const [wardCode, count] of wardCounts) {
    const ward = geo.wards.get(WardCode.parse(wardCode));
    if (ward === undefined) continue;
    (authorities.get(ward.lad) ?? authorities.set(ward.lad, new Map()).get(ward.lad)!).set(wardCode, count);
  }
  const regions = new Map<string, Map<string, Map<string, number>>>();
  for (const [lad, ws] of authorities) {
    const parent = geo.postcodes.hierarchy.authorities.get(lad);
    if (parent === undefined) continue;
    const region = placeAt(geo, "region", parent)?.code ?? parent;
    (regions.get(region) ?? regions.set(region, new Map()).get(region)!).set(lad, ws);
  }
  // One node per nation, holding each of its regions once (Wales has none: its authorities sit under the nation).
  const nations = new Map<string, { nation: Place; children: Node[] }>();
  for (const [region, as] of [...regions].toSorted(([a], [b]) => a.localeCompare(b))) {
    const regionPlace = placeAt(geo, "region", region) ?? placeAt(geo, "nation", region)!;
    const nation = regionPlace.level === "nation" ? regionPlace : [...geo.postcodes.hierarchy.nations].map(([code]) => placeAt(geo, "nation", code)!).find((p) => p.code[0] === region[0])!;
    const authorityNodes = [...as]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([lad, ws]) =>
        node(placeAt(geo, "authority", lad)!, { children: [...ws].toSorted(([a], [b]) => a.localeCompare(b)).map(([ward, count]) => node(placeAt(geo, "ward", ward)!, { count, unit: "postcodes" })) }),
      );
    const entry = nations.get(nation.code) ?? nations.set(nation.code, { nation, children: [] }).get(nation.code)!;
    entry.children.push(...(regionPlace.level === "nation" ? authorityNodes : [node(regionPlace, { children: authorityNodes })]));
  }
  return [...nations.values()].map(({ nation, children }) => node(nation, { children }));
}

export function ladderOf(geo: Geography, target: Place): Ladder {
  const { links, postcodesTotal } = linksFor(geo, target);
  const slice = sliceOf(target.level);
  const childList =
    slice === "administrative"
      ? (links.contains.regions ?? links.contains.authorities ?? links.contains.wards ?? [])
      : target.level === "area"
        ? (links.contains.districts ?? [])
        : target.level === "district"
          ? (links.contains.sectors ?? [])
          : target.level === "sector"
            ? (links.contains.postcodes ?? [])
            : [];
  const childrenLevel = childList[0]?.level;
  // Start below the subject: a nation and region therefore expose their complete
  // administrative subtree, while a postal area exposes districts then sectors.
  // Descend within the subject's own slice only, and never to a place already shown: a nation or region
  // lists authorities (their wards are one click down), an area lists districts and their sectors.
  const stop: Level = target.level === "nation" ? "authority" : slice === "administrative" ? "ward" : "sector";
  const ownTree = (link: Link): Node => {
    const place = placeAt(geo, link.level, link.code);
    if (place === undefined || link.level === stop || link.level === "ward" || link.level === "postcode" || link.level === "sector") return fromLink(link);
    const nested = linksFor(geo, place).links.contains;
    const descendants = slice === "administrative" ? (nested.regions ?? nested.authorities ?? nested.wards ?? []) : (nested.districts ?? nested.sectors ?? []);
    return fromLink(link, descendants.map(ownTree));
  };
  const related =
    target.level === "ward" || target.level === "authority"
      ? { title: "Related postcodes" as const, tree: postalTree(geo, target) }
      : target.level === "area" || target.level === "district" || target.level === "sector"
        ? { title: "Related administrative areas" as const, tree: administrativeTree(geo, target) }
        : undefined;
  return {
    slice,
    children: childList.map(ownTree),
    ...(childrenLevel === undefined ? {} : { childrenLevel }),
    ...(target.level === "sector" && postcodesTotal !== undefined && postcodesTotal > childList.length ? { showing: { shown: childList.length, total: postcodesTotal } } : {}),
    ...(related === undefined ? {} : { related }),
  };
}
