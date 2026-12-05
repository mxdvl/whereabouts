import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { Feature } from "./geo.ts";
import { mapOrdered } from "./iter.ts";

export const ONS_ROOT = "https://services1.arcgis.com/ESMARspQHYMw9BZ9/ArcGIS/rest/services";

const ArcGISError = z.object({
  error: z.object({ code: z.number(), details: z.array(z.string()).optional() }),
});

async function attempt<T>(url: URL | string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${url}`);
  const json: unknown = await response.json();
  // ArcGIS reports many failures as a 200 with an `error` body.
  const failure = ArcGISError.safeParse(json);
  if (failure.success) throw new Error(`ArcGIS ${failure.data.error.code}: ${url}`);
  return schema.parse(json);
}

export type Retry = Readonly<{ retries?: number; backoff?: number }>;

/**
 * Fetch JSON with retries, validating the shape at the boundary.
 * ONS's ArcGIS server intermittently returns empty bodies, 400s and 5xxs.
 */
export async function getJSON<T>(
  url: URL | string,
  schema: z.ZodType<T>,
  { retries = 4, backoff = 500 }: Retry = {},
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt(url, schema);
    } catch (error) {
      if (n >= retries) throw error;
      await setTimeout(backoff * 2 ** n);
    }
  }
}

const Catalogue = z.object({
  services: z.array(z.object({ name: z.string(), type: z.string() })),
});

/** Names of every FeatureServer in the ONS Geography catalogue. */
export async function listFeatureServers(retry?: Retry): Promise<readonly string[]> {
  const { services } = await getJSON(`${ONS_ROOT}?f=json`, Catalogue, retry);
  return services.filter((s) => s.type === "FeatureServer").map((s) => s.name);
}

export function layerURL(service: string, layer = 0): string {
  return `${ONS_ROOT}/${service}/FeatureServer/${layer}`;
}

const LayerInfo = z.object({
  maxRecordCount: z.number(),
  fields: z.array(z.object({ name: z.string(), type: z.string() })).readonly(),
});

export type LayerInfo = z.infer<typeof LayerInfo>;

export async function describeLayer(layer: string, retry?: Retry): Promise<LayerInfo> {
  return getJSON(`${layer}?f=json`, LayerInfo, retry);
}

const Count = z.object({ count: z.number() });
const Page = z.object({ features: z.array(Feature) });

export type QueryOptions = Readonly<{
  where?: string;
  /** Concurrent page requests. Pages are still yielded in order. */
  concurrency?: number;
  retry?: Retry;
}>;

function queryURL(layer: string, params: Readonly<Record<string, string>>): URL {
  const url = new URL(`${layer}/query`);
  url.search = new URLSearchParams({ where: "1=1", ...params }).toString();
  return url;
}

/**
 * Lazily page through a polygon layer, yielding GeoJSON features in BNG metres
 * (one decimal place). Pages are fetched concurrently but yielded in order.
 *
 * Throws if the number of features received differs from the server's count,
 * so a silently truncated download can never look complete.
 */
export async function* queryFeatures(
  layer: string,
  { where = "1=1", concurrency = 4, retry }: QueryOptions = {},
): AsyncGenerator<Feature, void, void> {
  const { maxRecordCount, fields } = await describeLayer(layer, retry);
  const oid = fields.find((f) => f.type === "esriFieldTypeOID")?.name;
  if (!oid) throw new Error(`No object id field on ${layer}`);

  const { count } = await getJSON(
    queryURL(layer, { where, returnCountOnly: "true", f: "json" }),
    Count,
    retry,
  );
  const size = Math.min(maxRecordCount, 2000);
  const offsets = Array.from({ length: Math.ceil(count / size) }, (_, i) => i * size);

  const fetchPage = (offset: number) =>
    getJSON(
      queryURL(layer, {
        where,
        outFields: "*",
        orderByFields: oid,
        outSR: "27700",
        geometryPrecision: "1",
        resultOffset: String(offset),
        resultRecordCount: String(size),
        f: "geojson",
      }),
      Page,
      retry,
    );

  let received = 0;
  for await (const page of mapOrdered(offsets, fetchPage, concurrency)) {
    for (const feature of page.features) {
      received++;
      yield feature;
    }
  }
  if (received !== count) {
    throw new Error(`Expected ${count} features from ${layer} but received ${received}`);
  }
}
