import { deepEqual as assertEquals, rejects } from "node:assert/strict";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cached, fetchPolicy, MissingCacheError, OFFLINE, type Provenance } from "./cache.ts";

const provenance: Provenance = { source: "https://example.test/x", service: "X", year: 2026, month: 8 };

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "whereabouts-"));
  const calls: string[] = [];
  const produce = (content: string) => async (partial: string) => {
    calls.push(partial);
    await writeFile(partial, content);
    return provenance;
  };
  return { path: join(dir, "x.csv"), dir, calls, produce };
}

test("--refetch implies --fetch", () => {
  assertEquals(fetchPolicy({ refetch: true }), { fetch: true, refetch: true });
  assertEquals(fetchPolicy({}), OFFLINE);
});

test("offline and missing: refuses, with a hint, and never produces", async () => {
  const { path, calls, produce } = await setup();
  await rejects(cached(path, OFFLINE, produce("a")), (error) => {
    return error instanceof MissingCacheError && /--fetch/.test(error.message);
  });
  assertEquals(calls, []);
});

test("--fetch fetches what is missing, then never again", async () => {
  const { path, dir, calls, produce } = await setup();
  const first = await cached(path, fetchPolicy({ fetch: true }), produce("hello"));
  assertEquals(first.fetched, true);
  assertEquals(first.meta.bytes, 5);
  assertEquals(await readFile(path, "utf8"), "hello");
  assertEquals((await readdir(dir)).toSorted(), ["x.csv", "x.csv.meta.json"]);

  // Even with --fetch, an existing file is left alone.
  const second = await cached(path, fetchPolicy({ fetch: true }), produce("different"));
  assertEquals(second.fetched, false);
  assertEquals(await readFile(path, "utf8"), "hello");
  assertEquals(calls.length, 1);

  // And offline works from the cache.
  assertEquals((await cached(path, OFFLINE, produce("nope"))).fetched, false);
});

test("--refetch replaces an existing file", async () => {
  const { path, produce } = await setup();
  await cached(path, fetchPolicy({ fetch: true }), produce("old"));
  const again = await cached(path, fetchPolicy({ refetch: true }), produce("newer"));
  assertEquals(again.fetched, true);
  assertEquals(await readFile(path, "utf8"), "newer");
  assertEquals(again.meta.bytes, 5);
});

test("a failed fetch leaves the existing file and no partial behind", async () => {
  const { path, dir, produce } = await setup();
  await cached(path, fetchPolicy({ fetch: true }), produce("keep me"));
  await rejects(
    cached(path, fetchPolicy({ refetch: true }), async (partial) => {
      await writeFile(partial, "half");
      throw new Error("network died");
    }),
    /network died/,
  );
  assertEquals(await readFile(path, "utf8"), "keep me");
  assertEquals((await readdir(dir)).toSorted(), ["x.csv", "x.csv.meta.json"]);
});

test("a file without a sidecar is never silently trusted", async () => {
  const { path, calls, produce } = await setup();
  await writeFile(path, "orphan");
  await rejects(cached(path, fetchPolicy({ fetch: true }), produce("x")), /no .*meta\.json/);
  assertEquals(calls, []);
});
