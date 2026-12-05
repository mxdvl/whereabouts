import { join } from "node:path";
import { listFeatureServers, ONS_ROOT } from "./arcgis.ts";
import { type Cached, cached, type FetchPolicy } from "./cache.ts";
import { latestNspl } from "./catalogue.ts";
import { download, hubCsvUrl } from "./download.ts";
import { CACHE_DIR } from "./paths.ts";

export const NSPL_CSV = join(CACHE_DIR, "nspl.csv");

/**
 * The latest National Statistics Postcode Lookup, as a CSV of every postcode
 * unit in the UK. Finding "latest" needs the network, so it only happens when
 * the policy allows a fetch and the file is missing (or `--refetch`).
 */
export function fetchNspl(policy: FetchPolicy): Promise<Cached> {
  return cached(NSPL_CSV, policy, async (partial) => {
    const release = latestNspl(await listFeatureServers());
    if (!release) throw new Error("No NSPL release found in the ONS catalogue");
    const source = await hubCsvUrl(`${ONS_ROOT}/${release.service}/FeatureServer`);
    await download(source, partial);
    return { source, service: release.service, year: release.year, month: release.month };
  });
}
