import { readFileSync } from "node:fs";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { z } from "zod";
import { WardCode } from "./codes.ts";
import { YearMonthCodec } from "./temporal.ts";
import { Ward } from "./ward.ts";

const File = z.object({
  type: z.literal("Topology"),
  vintage: YearMonthCodec,
  source: z.string(),
  transform: z.object({ scale: z.tuple([z.number(), z.number()]), translate: z.tuple([z.number(), z.number()]) }),
  attribution: z.array(z.string()).readonly(),
  objects: z.object({
    wards: z.object({
      type: z.literal("GeometryCollection"),
      geometries: z.array(z.object({ properties: Ward }).loose()).readonly(),
    }),
  }),
  // Arcs are ~900k points, built and checked by the pipeline; not re-validated here.
  arcs: z.array(z.unknown()),
});

/** `data/wards.topojson` sits one level above both `src/` and `dist/`. */
const file = () => new URL("../data/wards.topojson", import.meta.url);

export type WardIndex = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  wards: readonly Ward[];
  get: (code: WardCode) => Ward | undefined;
  /** The ward's outline as GeoJSON in BNG metres (EPSG:27700). */
  outline: (code: WardCode) => GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  search: (query: string, authority?: string) => readonly Ward[];
}>;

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

export function parseWards(json: unknown): WardIndex {
  const file = File.parse(json);
  const geometries = file.objects.wards.geometries;
  const wards = geometries.map((g) => g.properties);
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  const keys = wards.map((ward) => ({
    names: [ward.name, ward.nameCy].filter((n) => n !== undefined).map(normalise),
    authority: normalise(ward.ladName),
  }));
  const topology = file as unknown as Topology;

  return {
    vintage: file.vintage,
    attribution: file.attribution,
    wards,
    get: (code) => wards[byCode.get(code) ?? -1],
    outline: (code) => {
      const i = byCode.get(code);
      if (i === undefined) throw new Error(`Unknown ward ${code}`);
      return feature(topology, geometries[i] as never) as never;
    },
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

let loaded: WardIndex | undefined;

/** Load and parse the built data once. */
export function loadWards(): WardIndex {
  return (loaded ??= parseWards(JSON.parse(readFileSync(file(), "utf8"))));
}
