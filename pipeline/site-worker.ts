/** One build worker (`pipeline/site-build.ts`): loads the geography once and renders the pages whose path hashes to its index. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getHeapStatistics } from "node:v8";
import { parentPort, workerData } from "node:worker_threads";
import "temporal-polyfill/global";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "../src/node.ts";
import type { ShapedGeography as Geography } from "../src/places.ts";
import { murmur3_32 } from "./murmur3.ts";
import { renderPages } from "./site.ts";
import type { Written } from "./site-build.ts";
import { buildSprites } from "./sprites.ts";

export type Job = Readonly<{ index: number; workers: number; root: string; only?: readonly string[]; sectors: boolean }>;
export type Done = Readonly<{ index: number; files: readonly Written[]; seconds: number; heapMB: number }>;

const job = workerData as Job;
const start = performance.now();
const postal = loadPostal();
const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...(postal === undefined ? {} : { postal }) };
const files: Written[] = [];
let heap = 0;
const write = (file: string, text: string, kind: string) => {
  const target = join(job.root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  files.push({ kind, path: file, bytes: Buffer.byteLength(text) });
  if (files.length % 500 === 0) heap = Math.max(heap, getHeapStatistics().total_heap_size);
};
// Every worker builds the sprites (half a second) because pages need to know where a shape lives; worker 0 writes them.
const { files: spriteFiles, sprites } = buildSprites(geo);
if (job.index === 0) for (const [name, text] of spriteFiles) write(name, text, "sprite");
const wanted = (path: string) => (job.only === undefined || job.only.includes(path)) && murmur3_32(path) % job.workers === job.index;
renderPages(geo, sprites, write, { sectors: job.sectors, wanted });
heap = Math.max(heap, getHeapStatistics().total_heap_size);
parentPort!.postMessage({ index: job.index, files, seconds: (performance.now() - start) / 1000, heapMB: heap / 2 ** 20 } satisfies Done);
