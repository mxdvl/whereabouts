import { z } from "zod";
import { WardCode } from "./codes.ts";
import { YearMonthCodec } from "./temporal.ts";
import { arcBoxes, decodeGeometry, slim, type Packed } from "./arcs.ts";
import { Ward } from "./ward.ts";

const File = z.object({
  type: z.literal("Topology"),
  vintage: YearMonthCodec,
  source: z.string(),
  transform: z.object({ scale: z.tuple([z.number(), z.number()]), translate: z.tuple([z.number(), z.number()]) }),
  attribution: z.array(z.string()).readonly(),
  params: z.object({ tiers: z.array(z.number()) }).loose().optional(),
});

export type WardIndex = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  wards: readonly Ward[];
  get: (code: WardCode) => Ward | undefined;
  /** The ward's outline as GeoJSON in BNG metres (EPSG:27700), with the points of map tier `tier` (default: all of them, the ward map's). */
  outline: (code: WardCode, tier?: number) => GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  search: (query: string, authority?: string) => readonly Ward[];
  /** Wards whose bounding box overlaps the rectangle (BNG metres), in file order. A superset of those that truly intersect it. */
  intersecting: (bounds: Bounds) => readonly Ward[];
}>;

/** A rectangle in BNG metres. */
export type Bounds = Readonly<{ minE: number; minN: number; maxE: number; maxN: number }>;

/** Lowercase, no accents or punctuation, `&` as `and`: "St. Mary's" ~ "st marys". */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Each ward's bounding box: the union of the boxes of the arcs it uses (no geometry decoded). */
function wardBoxes(packed: Packed, wardArcs: readonly unknown[]): Float64Array {
  const arcs = arcBoxes(packed);
  const boxes = new Float64Array(4 * wardArcs.length);
  wardArcs.forEach((nested, i) => {
    let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
    function visit(value: unknown): void {
      if (Array.isArray(value)) return value.forEach(visit);
      const k = (value as number) < 0 ? ~(value as number) : (value as number); // a negative index is the arc reversed
      minE = Math.min(minE, arcs[4 * k]!); minN = Math.min(minN, arcs[4 * k + 1]!);
      maxE = Math.max(maxE, arcs[4 * k + 2]!); maxN = Math.max(maxN, arcs[4 * k + 3]!);
    }
    visit(nested);
    boxes.set([minE, minN, maxE, maxN], 4 * i);
  });
  return boxes;
}

/** What the Worker keeps of the wards: everything but the shapes (`index` in `worker/generate.ts`). */
const Index = z.object({ vintage: YearMonthCodec, attribution: z.array(z.string()).readonly(), wards: z.array(Ward) });

/** The ward index as text, with no geometry: properties and neighbours only (about 1 MB). */
export function wardIndexText(index: WardIndex): string {
  return JSON.stringify({ vintage: index.vintage.toString(), attribution: index.attribution, wards: index.wards });
}

const noShapes = (): never => { throw new Error("this ward index has no geometry: pages and maps are pre-built (pipeline/site.ts)"); };

/** Index the text of `wardIndexText`: names, neighbours and search, and no shapes (`outline` and `intersecting` throw). */
export function parseWardIndex(text: string): WardIndex {
  const { vintage, attribution, wards } = Index.parse(JSON.parse(text));
  return indexOf(vintage, attribution, wards, { outline: noShapes, intersecting: noShapes });
}

/** Index the packed ward topology (`src/arcs.ts`): properties are kept, arcs stay bytes and an outline is decoded per call. */
export function parseWards(source: Packed): WardIndex {
  const file = File.parse(source.head);
  const wards = source.head.objects["wards"]!.geometries.map((g) => Ward.parse(g.properties));
  // Keep only the arcs' structure: the properties are in `wards`, and the rest of the head can go.
  const packed = slim(source, ["wards"]);
  const geometries = packed.head.objects["wards"]!.geometries;
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  let boxes: Float64Array | undefined; // minE, minN, maxE, maxN for each ward, built on first use
  return indexOf(file.vintage, file.attribution, wards, {
    outline: (code, tier) => {
      const i = byCode.get(code);
      if (i === undefined) throw new Error(`Unknown ward ${code}`);
      const geometry = geometries[i]!;
      return { type: "Feature", properties: wards[i]!, geometry: decodeGeometry(packed, geometry, tier) };
    },
    intersecting: (bounds) => {
      boxes ??= wardBoxes(packed, geometries.map((g) => (g as { arcs?: unknown }).arcs));
      const b = boxes;
      return wards.filter((_, i) => b[4 * i]! <= bounds.maxE && b[4 * i + 2]! >= bounds.minE && b[4 * i + 1]! <= bounds.maxN && b[4 * i + 3]! >= bounds.minN);
    },
  });
}

function indexOf(vintage: Temporal.PlainYearMonth, attribution: readonly string[], wards: readonly Ward[], shapes: Pick<WardIndex, "outline" | "intersecting">): WardIndex {
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  const keys = wards.map((ward) => ({
    names: [ward.name, ward.nameCy].filter((n) => n !== undefined).map(normalise),
    authority: normalise(ward.ladName),
  }));
  return {
    vintage,
    attribution,
    wards,
    get: (code) => wards[byCode.get(code) ?? -1],
    ...shapes,
    search: (query, authority) => {
      const q = normalise(query);
      if (q === "") return [];
      const a = authority === undefined ? undefined : normalise(authority);
      const inAuthority = (i: number) => a === undefined || keys[i]!.authority.includes(a);
      const hits = (matches: (name: string) => boolean) =>
        wards.filter((_, i) => inAuthority(i) && keys[i]!.names.some(matches));
      const exact = hits((name) => name === q);
      return exact.length > 0 ? exact : hits((name) => name.includes(q));
    },
  };
}
