import { createWriteStream } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describeLayer, layerURL, listFeatureServers, queryFeatures } from "./arcgis.ts";
import { type Cached, cached, type FetchPolicy } from "./cache.ts";
import { latestBoundary } from "./catalogue.ts";
import { CACHE_DIR } from "./paths.ts";
import { WardProperties } from "../src/ward.ts";

export const WARDS_NDJSON = join(CACHE_DIR, "wards.ndjson");

/** Field names carry the vintage (`WD26CD`), so find them by pattern. */
const FIELDS = {
  code: /^WD\d\dCD$/i,
  name: /^WD\d\dNM$/i,
  nameCy: /^WD\d\dNMW$/i,
  lad: /^LAD\d\dCD$/i,
  ladName: /^LAD\d\dNM$/i,
} as const;

function resolveFields(names: readonly string[]): Record<keyof typeof FIELDS, string> {
  const find = (key: keyof typeof FIELDS) => {
    const matches = names.filter((name) => FIELDS[key].test(name));
    if (matches.length !== 1) throw new Error(`Expected one ${key} field, found [${matches}]`);
    return matches[0]!;
  };
  return { code: find("code"), name: find("name"), nameCy: find("nameCy"), lad: find("lad"), ladName: find("ladName") };
}

/**
 * Every ward in England and Wales for the latest vintage, as one GeoJSON
 * feature per line in BNG metres, with properties parsed into {@link WardProperties}.
 */
export function fetchWards(policy: FetchPolicy): Promise<Cached> {
  return cached(WARDS_NDJSON, policy, async (partial) => {
    const release = latestBoundary(await listFeatureServers(), "WD");
    if (!release) throw new Error("No ward boundaries found in the ONS catalogue");
    const layer = layerURL(release.service);
    const { fields: layerFields } = await describeLayer(layer);
    const fields = resolveFields(layerFields.map((f) => f.name));
    const where = `${fields.code} LIKE 'E%' OR ${fields.code} LIKE 'W%'`;

    let records = 0;
    const lines = (async function* () {
      for await (const feature of queryFeatures(layer, { where })) {
        const p = feature.properties;
        const properties = WardProperties.parse({
          code: p[fields.code],
          name: p[fields.name],
          nameCy: p[fields.nameCy],
          lad: p[fields.lad],
          ladName: p[fields.ladName],
        });
        records++;
        yield `${JSON.stringify({ type: "Feature", properties, geometry: feature.geometry })}\n`;
      }
    })();
    await pipeline(Readable.from(lines), createWriteStream(partial));

    return { source: layer, service: release.service, year: release.year, month: release.month, records };
  });
}
