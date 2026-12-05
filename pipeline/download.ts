import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { z } from "zod";
import { getJSON, type Retry } from "./arcgis.ts";

const Service = z.object({ serviceItemId: z.string() });
const Export = z.object({ status: z.string(), resultUrl: z.string().optional() });

export type HubOptions = Readonly<{ pollMs?: number; attempts?: number; retry?: Retry }>;

/**
 * The ArcGIS Hub bulk-CSV URL for a hosted layer, for tables too big to page
 * (NSPL has 2.7M rows; paging it takes about 100 minutes, this takes seconds).
 * Hub prepares the export on request, so poll until it is ready.
 */
export async function hubCsvUrl(
  featureServer: string,
  layer = 0,
  { pollMs = 5_000, attempts = 60, retry }: HubOptions = {},
): Promise<string> {
  const { serviceItemId } = await getJSON(`${featureServer}?f=json`, Service, retry);
  const api = `https://hub.arcgis.com/api/download/v1/items/${serviceItemId}/csv?redirect=false&layers=${layer}`;
  for (let n = 0; n < attempts; n++) {
    const { status, resultUrl } = await getJSON(api, Export, retry);
    if (status === "Completed" && resultUrl) return resultUrl;
    await setTimeout(pollMs);
  }
  throw new Error(`Hub export did not complete: ${featureServer}`);
}

/** Stream a URL to a file without buffering it. */
export async function download(url: string, path: string): Promise<void> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${response.status}: ${url}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(path));
}
