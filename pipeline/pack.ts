/**
 * Pack each built `<name>.topo.json` into its head (no arcs) and its arcs as bytes (`src/arcs.ts`): what the runtime
 * loads, so it never parses ~900k points into objects. The file names are in `src/data-files.ts`. Offline.
 */
import { readFile, writeFile } from "node:fs/promises";
import { splitTopology } from "../src/arcs.ts";
import { filesOf, SUFFIXES, TOPOLOGY_BASES } from "../src/data-files.ts";
import type { Cached } from "./cache.ts";
import { DATA_DIR } from "./paths.ts";

/** Pack one topology file (`path` ends in `.topo.json`). */
export async function packFile(path: string): Promise<number> {
  const { head, bin } = splitTopology(JSON.parse(await readFile(path, "utf8")));
  const base = path.slice(0, -SUFFIXES.topology.length);
  const { head: headFile, arcs } = filesOf(base);
  await writeFile(headFile, `${head}\n`);
  await writeFile(arcs, bin);
  return Buffer.byteLength(head) + bin.byteLength;
}

/** The `pack` step: pack every topology that exists. */
export async function packAll(): Promise<Cached> {
  let bytes = 0;
  for (const name of TOPOLOGY_BASES) {
    try {
      const size = await packFile(`${DATA_DIR}/${filesOf(name).topology}`);
      bytes += size;
      console.log(`pack: ${name} ${(size / 1e6).toFixed(2)} MB`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return { path: DATA_DIR, meta: { source: "pipeline/pack.ts", service: "packed topologies", year: 0, month: 0, fetchedAt: Temporal.Now.instant(), bytes }, fetched: true };
}
