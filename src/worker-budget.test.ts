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
