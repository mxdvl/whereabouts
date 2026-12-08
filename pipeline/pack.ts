/**
 * Pack each built `<name>.topo.json` into `<name>.head.txt` (no arcs) and `<name>.arcs.bin` (the arcs as
 * bytes, `src/arcs.ts`): what the runtime loads, so it never parses ~900k points into objects. Offline.
 */
import { readFile, writeFile } from "node:fs/promises";
import { splitTopology } from "../src/arcs.ts";
import type { Cached } from "./cache.ts";
import { DATA_DIR } from "./paths.ts";

const NAMES = ["england-wales", "postal/sectors", "postal/districts", "postal/areas"] as const;

/** Pack one topology file (`path` ends in `.topo.json`). */
export async function packFile(path: string): Promise<number> {
  const { head, bin } = splitTopology(JSON.parse(await readFile(path, "utf8")));
  const base = path.slice(0, -".topo.json".length);
  await writeFile(`${base}.head.txt`, `${head}\n`);
  await writeFile(`${base}.arcs.bin`, bin);
  return Buffer.byteLength(head) + bin.byteLength;
}

/** The `pack` step: pack every topology that exists. */
export async function packAll(): Promise<Cached> {
  let bytes = 0;
  for (const name of NAMES) {
    try {
      const size = await packFile(`${DATA_DIR}/${name}.topo.json`);
      bytes += size;
      console.log(`pack: ${name} ${(size / 1e6).toFixed(2)} MB`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return { path: DATA_DIR, meta: { bytes, service: "packed topologies", fetchedAt: new Date().toISOString() } as never, fetched: true };
}
