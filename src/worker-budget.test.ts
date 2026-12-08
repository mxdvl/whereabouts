/**
 * Why the Worker once died with Error 1102 or "Script startup exceeded CPU time limit": data parsed at
 * startup, and a parsed topology (~80 MB of heap) held at runtime. These keep both out.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { test } from "node:test";

const WORKER = new URL("../worker/index.ts", import.meta.url);

test("worker/index.ts evaluates nothing large at startup: no JSON imports of any size beyond a small manifest", () => {
  const imports = [...readFileSync(WORKER, "utf8").matchAll(/^import\s[^;]*?from\s+"([^"]+)"([^;]*);/gm)];
  const evaluated = imports.filter(([, , attributes]) => /type:\s*"json"/.test(attributes!)).map(([, path]) => path!);
  for (const path of evaluated) {
    const bytes = statSync(new URL(path, WORKER)).size;
    // A JSON import is a JS object literal run at startup (about 1 s of CPU allowed): only small files.
    assert.ok(bytes < 500_000, `${path} is ${bytes} bytes: import it as text or bytes and parse on first use`);
    assert.ok(!path.endsWith(".topo.json"), `${path}: topologies are loaded packed (src/arcs.ts)`);
  }
});

test("the loaded geography (wards and every administrative outline) holds under 25 MB of heap", () => {
  const out = execFileSync(process.execPath, ["--expose-gc", new URL("../scripts/heap-probe.ts", import.meta.url).pathname], { encoding: "utf8" });
  const { addedMB } = JSON.parse(out) as { addedMB: number };
  assert.ok(addedMB < 25, `${addedMB.toFixed(1)} MB (was about 82 MB when the topology was kept parsed)`);
});

/** Every file `worker/index.ts` can load: relative imports followed, bare packages listed. */
function reachable(entry: URL): Readonly<{ files: ReadonlySet<string>; packages: ReadonlySet<string> }> {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: URL) => {
    if (files.has(file.pathname)) return;
    files.add(file.pathname);
    if (!/\.tsx?$/.test(file.pathname)) return;
    for (const [, path] of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s(?!type\s)[^;]*?from\s+"([^"]+)"/gm)) {
      if (path!.startsWith(".")) visit(new URL(path!, file));
      else packages.add(path!);
    }
  };
  visit(entry);
  return { files, packages };
}

test("the Worker bundle holds no geometry: no topology, arcs, outlines, map drawing or rasteriser is reachable from it", () => {
  const { files, packages } = reachable(WORKER);
  const list = [...files].map((f) => f.slice(new URL("../", import.meta.url).pathname.length));
  const forbidden = list.filter((f) => /(^|\/)(arcs|outlines|ward-shapes|postal-map|place-maps|png|node|render|geometry)\.ts$|^src\/place-map\/|^pipeline\/|\.(arcs\.bin|topo\.json)$|\.head\.txt$|^data\/postal\//.test(f));
  assert.deepEqual(forbidden, [], "geometry (or the code that decodes or draws it) is in the Worker's import graph");
  assert.deepEqual([...packages].filter((p) => /resvg|topojson/.test(p)), [], "no rasteriser or topology library");
  assert.ok(list.includes("worker/wards-index.txt") && list.includes("src/wards.ts"), `the cheap ward index is what it loads: ${list.join(", ")}`);
});

test("the ward index the Worker loads has names, parents and neighbours and not one coordinate; it parses without geometry", async () => {
  const { wardIndexText, parseWardIndex } = await import("./wards.ts");
  const { loadWards } = await import("./node.ts");
  const text = wardIndexText(loadWards());
  assert.ok(text.length < 2_000_000, `${text.length} bytes`);
  assert.ok(!/arcs|coordinates|geometry|transform/.test(text), "no geometry in the index");
  const index = parseWardIndex(text);
  assert.deepEqual(JSON.parse(JSON.stringify(index.wards)), JSON.parse(JSON.stringify(loadWards().wards)), "it round-trips to exactly the wards of the topology");
  assert.equal(index.vintage.toString(), loadWards().vintage.toString());
  assert.deepEqual(index.attribution, loadWards().attribution);
  assert.deepEqual(index.search("hackney wick").map((w) => w.code), ["E05009374"]);
  assert.equal("outline" in index, false);
});

test("the Worker's ward index stays small: a cold isolate parses it on the first request (10 ms of CPU on the free plan)", async () => {
  const { wardIndexText, parseWardIndex } = await import("./wards.ts");
  const { loadWards } = await import("./node.ts");
  const text = wardIndexText(loadWards());
  // The size is the deterministic budget (about 512 KB parses in 2 to 3 ms locally). Wall time on a shared CI runner is
  // noise (39 ms seen), so it is only a ceiling for a catastrophic regression; the real check is `cpuTimeMs` in the Workers log.
  assert.ok(text.length < 600_000, `the ward index is ${text.length} bytes`);
  parseWardIndex(text);
  const start = performance.now();
  parseWardIndex(text);
  const ms = performance.now() - start;
  console.log(`parseWardIndex: ${ms.toFixed(1)} ms for ${text.length} bytes`);
  assert.ok(ms < 250, `${ms.toFixed(1)} ms`);
});
