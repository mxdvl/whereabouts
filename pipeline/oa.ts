import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { layerURL, queryFeatures } from "./arcgis.ts";
import { type Cached, cached, type FetchPolicy } from "./cache.ts";
import { CACHE_DIR } from "./paths.ts";

export const OA_NDJSON = join(CACHE_DIR, "output-areas.ndjson");

/**
 * The Output Area boundaries the postal outlines are built from: Census 2021 (OA21), generalised
 * to 20 m and clipped to the coastline (`BGC`), in British National Grid. Layer 0 of this service.
 * Fetching them was approved once (pull request 38): they are only ever fetched by the explicit
 * `--fetch` of the `oa` step, into `data/cache/`, and never refetched without `--refetch`.
 * Roughly 55 to 85 MB for 188,880 areas.
 */
export const OA_SERVICE = "OA_2021_EW_BGC_V2_RUC";

const OaProperties = z.object({ OA21CD: z.string().regex(/^[EW]00\d{6}$/) });

/** Every Output Area of England and Wales as one GeoJSON feature per line (`properties.code`), BNG metres. */
export function fetchOutputAreas(policy: FetchPolicy): Promise<Cached> {
  return cached(OA_NDJSON, policy, async (partial) => {
    const layer = layerURL(OA_SERVICE);
    let records = 0;
    const lines = (async function* () {
      for await (const feature of queryFeatures(layer, { where: "OA21CD LIKE 'E%' OR OA21CD LIKE 'W%'" })) {
        const { OA21CD } = OaProperties.parse(feature.properties);
        records++;
        yield `${JSON.stringify({ type: "Feature", properties: { code: OA21CD }, geometry: feature.geometry })}\n`;
      }
    })();
    await pipeline(Readable.from(lines), createWriteStream(partial));
    // The vintage is the census year; ONS gives no month for it.
    return { source: layer, service: OA_SERVICE, year: 2021, month: 0, records };
  });
}
