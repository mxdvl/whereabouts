/**
 * The wards' shapes, from the packed topology (`src/arcs.ts`): build time and Node only. The Worker holds none
 * (`wards.ts` has the index it uses), so nothing here may be reachable from `worker/index.ts` (a test checks).
 */
import { z } from "zod";
import { arcBoxes, decodeGeometry, slim, type Packed } from "./arcs.ts";
import { YearMonthCodec } from "./temporal.ts";
import { Ward } from "./ward.ts";
import { indexOf, type Bounds, type WardIndex } from "./wards.ts";
import type { WardCode } from "./codes.ts";

const File = z.object({
  type: z.literal("Topology"),
  vintage: YearMonthCodec,
  source: z.string(),
  transform: z.object({ scale: z.tuple([z.number(), z.number()]), translate: z.tuple([z.number(), z.number()]) }),
  attribution: z.array(z.string()).readonly(),
  params: z
    .object({ tiers: z.array(z.number()) })
    .loose()
    .optional(),
});

export type WardShapes = WardIndex &
  Readonly<{
    /** The ward's outline as GeoJSON in BNG metres (EPSG:27700), with the points of map tier `tier` (default: all of them, the ward map's). */
    outline: (code: WardCode, tier?: number) => GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
    /** Wards whose bounding box overlaps the rectangle (BNG metres), in file order. A superset of those that truly intersect it. */
    intersecting: (bounds: Bounds) => readonly Ward[];
  }>;

/** Each ward's bounding box: the union of the boxes of the arcs it uses (no geometry decoded). */
function wardBoxes(packed: Packed, wardArcs: readonly (readonly (readonly number[])[] | readonly (readonly (readonly number[])[])[])[]): Float64Array {
  const arcs = arcBoxes(packed);
  const boxes = new Float64Array(4 * wardArcs.length);
  wardArcs.forEach((nested, i) => {
    let minE = Infinity,
      minN = Infinity,
      maxE = -Infinity,
      maxN = -Infinity;
    function visit(value: unknown): void {
      if (Array.isArray(value)) return value.forEach(visit);
      const k = (value as number) < 0 ? ~(value as number) : (value as number); // a negative index is the arc reversed
      minE = Math.min(minE, arcs[4 * k]!);
      minN = Math.min(minN, arcs[4 * k + 1]!);
      maxE = Math.max(maxE, arcs[4 * k + 2]!);
      maxN = Math.max(maxN, arcs[4 * k + 3]!);
    }
    visit(nested);
    boxes.set([minE, minN, maxE, maxN], 4 * i);
  });
  return boxes;
}

/** Index the packed ward topology (`src/arcs.ts`): properties are kept, arcs stay bytes and an outline is decoded per call. */
export function parseWards(source: Packed): WardShapes {
  const file = File.parse(source.head);
  const wards = source.head.objects["wards"]!.geometries.map((g) => Ward.parse(g.properties));
  // Keep only the arcs' structure: the properties are in `wards`, and the rest of the head can go.
  const packed = slim(source, ["wards"]);
  const geometries = packed.head.objects["wards"]!.geometries;
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  let boxes: Float64Array | undefined; // minE, minN, maxE, maxN for each ward, built on first use
  return {
    ...indexOf(file.vintage, file.attribution, wards),
    outline: (code, tier) => {
      const i = byCode.get(code);
      if (i === undefined) throw new Error(`Unknown ward ${code}`);
      const geometry = geometries[i]!;
      return { type: "Feature", properties: wards[i]!, geometry: decodeGeometry(packed, geometry, tier) };
    },
    intersecting: (bounds) => {
      boxes ??= wardBoxes(
        packed,
        geometries.map((g) => g.arcs),
      );
      const b = boxes;
      return wards.filter((_, i) => b[4 * i]! <= bounds.maxE && b[4 * i + 2]! >= bounds.minE && b[4 * i + 1]! <= bounds.maxN && b[4 * i + 3]! >= bounds.minN);
    },
  };
}
