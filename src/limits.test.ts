import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { LIMITS, SITE_LIMITS, siteLimitProblems, type SiteFile } from "./limits.ts";

const MiB = 2 ** 20;
const files = (count: number, bytes = 1000): readonly SiteFile[] => Array.from({ length: count }, (_, i) => ({ path: `/f${i}`, bytes }));

test("the site limits: a site at the headroom passes, one file over fails", () => {
  const { headroom, hard } = SITE_LIMITS;
  deepEqual(siteLimitProblems(files(headroom.files), headroom), []);
  equal(siteLimitProblems(files(headroom.files + 1), headroom).length, 1);
  deepEqual(siteLimitProblems(files(headroom.files + 1), hard), [], "over the headroom is a warning, not a failure");
  match(siteLimitProblems(files(hard.files + 1), hard)[0]!, /20001 files, over 20000/);
});

test("the site limits: one file over 20 MiB fails the headroom, over 25 MiB the build", () => {
  const { headroom, hard } = SITE_LIMITS;
  const big = (mib: number) => [...files(10), { path: "/maps/big.svg", bytes: mib * MiB }];
  deepEqual(siteLimitProblems(big(20), headroom), []);
  match(siteLimitProblems(big(20.5), headroom)[0]!, /\/maps\/big\.svg is 20\.5 MiB, over 20 MiB/);
  deepEqual(siteLimitProblems(big(25), hard), []);
  match(siteLimitProblems(big(26), hard)[0]!, /over 25 MiB/);
});

test("the numbers are the platform's: headroom is below the hard limit", () => {
  equal(LIMITS.assetFiles, 20_000);
  equal(LIMITS.assetFileBytes, 25 * MiB);
  ok(LIMITS.assetFilesHeadroom < LIMITS.assetFiles && LIMITS.assetFileBytesHeadroom < LIMITS.assetFileBytes);
});

test("wrangler.jsonc and mise.toml, which cannot import limits.ts, say the same", () => {
  const wrangler = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
  const mise = readFileSync(new URL("../mise.toml", import.meta.url), "utf8");
  match(wrangler, new RegExp(`SITE_WORKERS=${LIMITS.siteWorkersOnBuild} node --max-old-space-size=${LIMITS.siteProcessHeapMb} `));
  match(mise, new RegExp(`node --max-old-space-size=${LIMITS.siteProcessHeapMb} pipeline/site\\.ts`));
  const build = readFileSync(new URL("../pipeline/site-build.ts", import.meta.url), "utf8");
  ok(build.includes("LIMITS.siteWorkerHeapMb") && build.includes("LIMITS.siteWorkerMemoryBytes"), "the site build takes its memory budget from here");
});
