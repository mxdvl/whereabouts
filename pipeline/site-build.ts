/**
 * The parallel site build: pages are partitioned over `node:worker_threads` by `murmur3_32(path) % workers`, so every
 * page is rendered by exactly one worker and written straight to its own path. The hash only decides who renders what:
 * the output is the same for any number of workers. The main thread holds no geometry; it collects what each worker wrote.
 */
import { availableParallelism, totalmem } from "node:os";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { DISCOVERY, SECURITY } from "../src/http.ts";
import { checkFileLimit, extras } from "./discovery.ts";
import type { Done, Job } from "./site-worker.ts";

/** Workers Static Assets `_headers`: the page headers of the Worker's own pages, for every asset. */
export const HEADERS = `/*\n${Object.entries({ ...SECURITY, ...DISCOVERY }).map(([name, value]) => `  ${name}: ${value}`).join("\n")}\n`;

export type Written = Readonly<{ kind: string; path: string; bytes: number }>;
export type BuildOptions = Readonly<{ root: string; workers?: number; only?: readonly string[]; sectors?: boolean }>;
export type Built = Readonly<{ files: readonly Written[]; perWorker: readonly Done[] }>;

/** One core is left for the main thread and the rest of the machine, and each worker budgets 3 GiB (it holds the whole geography: 0.8 GB at least), so a 16 GiB machine runs 5. */
export const defaultWorkers = (): number => Math.max(1, Math.min(availableParallelism() - 1, Math.floor(totalmem() / 3 / 2 ** 30)));

/** Render the site into `options.root` (emptied first); the caller swaps it into place once this resolves. */
export async function buildSite({ root, workers = defaultWorkers(), only, sectors = true }: BuildOptions): Promise<Built> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const url = new URL("./site-worker.ts", import.meta.url);
  const perWorker = await Promise.all(Array.from({ length: workers }, (_, index) => new Promise<Done>((resolve, reject) => {
    const job: Job = { index, workers, root, sectors, ...(only === undefined ? {} : { only }) };
    const worker = new Worker(url, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 2048 } });
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", (code) => code !== 0 && reject(new Error(`site worker ${index} exited with ${code}`)));
  })));
  const pages = perWorker.flatMap((done) => done.files);
  // robots.txt, llms.txt, /data and the sitemaps: a handful of files, listing the pages the workers wrote.
  const added = extras(pages.map((f) => f.path));
  for (const { file, text } of added) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const written = [...pages, ...added.map(({ file, text, kind }) => ({ kind, path: file, bytes: Buffer.byteLength(text) }))];
  if (only === undefined) checkFileLimit(written.length + 1); // + _headers
  // Last: `mise run site` skips the build when this exists, so a build that stopped half way is run again.
  writeFileSync(join(root, "_headers"), HEADERS);
  const files = [...written, { kind: "headers", path: "_headers", bytes: Buffer.byteLength(HEADERS) }].sort((a, b) => (a.path < b.path ? -1 : 1));
  return { files, perWorker };
}
