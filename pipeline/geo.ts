import { z } from "zod";

/** `[easting, northing]` in BNG metres (EPSG:27700). See GLOSSARY.md. */
const Position = z.tuple([z.number(), z.number()]).rest(z.number());
const Ring = z.array(Position);
const Polygon = z.object({ type: z.literal("Polygon"), coordinates: z.array(Ring) });
const MultiPolygon = z.object({
  type: z.literal("MultiPolygon"),
  coordinates: z.array(z.array(Ring)),
});

/** Mutable on purpose: it is handed to topojson-server, whose GeoJSON types are mutable. */
export const Geometry = z.discriminatedUnion("type", [Polygon, MultiPolygon]);
export type Geometry = z.infer<typeof Geometry>;

export const Feature = z
  .object({
    type: z.literal("Feature"),
    properties: z.record(z.string(), z.unknown()).readonly(),
    geometry: Geometry,
  })
  .readonly();
export type Feature = z.infer<typeof Feature>;
