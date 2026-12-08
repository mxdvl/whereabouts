import { deepEqual, equal, ok } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { ADMINISTRATIVE, dataFilesOf, SHIPPED, TOPOLOGY_BASES } from "./data-files.ts";

const root = (path: string) => new URL(`../${path}`, import.meta.url);
const text = (path: string) => readFileSync(root(path), "utf8");

test("the administrative topology has its three files, the head is `.txt` (a `.json` import is evaluated at Worker startup)", () => {
  const files = dataFilesOf(ADMINISTRATIVE);
  for (const file of Object.values(files)) ok(existsSync(root(file)), file);
  ok(files.head.endsWith(".head.txt"));
  ok(!files.head.endsWith(".json"));
});

test("the npm package ships the runtime pair of the administrative topology", () => {
  const { files } = JSON.parse(text("package.json")) as { files: string[] };
  for (const file of SHIPPED) ok(files.includes(file), `${file} is in package.json files`);
});

test("the Worker's module declarations cover the packed suffixes, and the rules never bundle `.json` as a module", () => {
  const modules = text("worker/modules.d.ts");
  ok(modules.includes('"*.arcs.bin"') && modules.includes('"*.head.txt"'));
  const wrangler = text("wrangler.jsonc");
  ok(!/"globs":[^\]]*\.json/.test(wrangler), "no rule for .json");
});

test("every topology the pack step knows is the administrative one or a postal level", () => {
  deepEqual(TOPOLOGY_BASES, [ADMINISTRATIVE, "postal/sectors", "postal/districts", "postal/areas"]);
  equal(new Set(TOPOLOGY_BASES).size, TOPOLOGY_BASES.length);
});
