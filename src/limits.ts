/**
 * Every number the project is held to, with where it comes from and why. Tests, the site build and the docs
 * (`docs/ARCHITECTURE.md`, `docs/RUNBOOK.md`) take them from here. `wrangler.jsonc` and `mise.toml` cannot import
 * this file, so `src/limits.test.ts` checks that they say the same. No `node:*` imports.
 */

const MiB = 2 ** 20;
const GiB = 2 ** 30;

export const LIMITS = {
  /** Cloudflare Workers, free plan: CPU time per request. Over it the request fails (Error 1102, outcome `exceededCpu`, HTTP 503). Read `cpuTimeMs` in the Workers log. */
  workerCpuMs: 10,
  /** Workers Static Assets, free plan: files per deployment. Pages and maps are assets (free and unmetered), so this bounds the site. */
  assetFiles: 20_000,
  /** Workers Static Assets: the size of one file. */
  assetFileBytes: 25 * MiB,
  /** What `check` and the build warn at: headroom for growth, so a new page kind does not turn the deploy red by surprise. */
  assetFilesHeadroom: 19_500,
  assetFileBytesHeadroom: 20 * MiB,
  /** Workers Builds: the build (install, `pipeline/site.ts`, upload) is killed after this. Measured 18 min 22 s in production (issue 56). */
  buildMinutes: 20,
  /** `SITE_WORKERS` on Workers Builds (`wrangler.jsonc` `build.command`): two workers keep the site build inside the build image's memory. */
  siteWorkersOnBuild: 2,
  /** Each site worker thread holds the whole geography (0.8 GB at least) and one page; the default count budgets this much memory per worker. */
  siteWorkerMemoryBytes: 3 * GiB,
  /** `resourceLimits.maxOldGenerationSizeMb` of a site worker thread (`pipeline/site-build.ts`). */
  siteWorkerHeapMb: 2048,
  /** `node --max-old-space-size` of the site build's main process (`mise.toml`, `wrangler.jsonc`). */
  siteProcessHeapMb: 4096,
  /** The development machine: one heavy job (site build, data step, wrangler build) at a time. */
  machineMemoryBytes: 16 * GiB,
  /** The ward index the Worker parses on its first request (`worker/wards-index.txt`): about 512 KB, 2 to 3 ms of CPU locally. A size, because wall time on a shared runner is noise. */
  wardIndexBytes: 600_000,
  /** A JSON import in the Worker is a JS object literal evaluated at startup (the cause of the startup CPU failure): none above this. */
  workerJsonImportBytes: 500_000,
  /** Heap the loaded geography may add in a process that serves (`scripts/heap-probe.ts`), in MB: was about 82 MB when the topology was kept parsed. */
  geographyHeapMB: 25,
} as const;

export type SiteFile = Readonly<{ path: string; bytes: number }>;
export type SiteLimits = Readonly<{ files: number; fileBytes: number }>;

/** The headroom the tests assert and the hard limits the build fails at. */
export const SITE_LIMITS: Readonly<{ headroom: SiteLimits; hard: SiteLimits }> = {
  headroom: { files: LIMITS.assetFilesHeadroom, fileBytes: LIMITS.assetFileBytesHeadroom },
  hard: { files: LIMITS.assetFiles, fileBytes: LIMITS.assetFileBytes },
};

/** What is wrong with a site of these files: more files than `limits.files`, or a file over `limits.fileBytes`. Empty when it fits. Pure. */
export function siteLimitProblems(files: readonly SiteFile[], limits: SiteLimits): readonly string[] {
  const problems: string[] = [];
  if (files.length > limits.files) problems.push(`${files.length} files, over ${limits.files}`);
  for (const { path, bytes } of files) {
    if (bytes > limits.fileBytes) problems.push(`${path} is ${(bytes / MiB).toFixed(1)} MiB, over ${limits.fileBytes / MiB} MiB`);
  }
  return problems;
}
