import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ADMINISTRATIVE, dataFilesOf } from "./data-files.ts";
import { AdministrativeTopology, Head, Topology } from "./topology-schema.ts";

const file = new URL(`../${dataFilesOf(ADMINISTRATIVE).topology}`, import.meta.url);

test("the administrative topology parses and the parse changes nothing: same members, same order, same numbers", () => {
  const json: unknown = JSON.parse(readFileSync(file, "utf8"));
  const start = performance.now();
  const parsed = AdministrativeTopology.parse(json);
  const ms = performance.now() - start;
  console.log(`AdministrativeTopology.parse: ${ms.toFixed(0)} ms for ${parsed.arcs.length} arcs (build time only, never in the Worker)`);
  deepEqual(parsed, json, "nothing is dropped, added or changed");
  // Members of the top level come out in schema order (`topologyFile` writes its own order); inside, the order is the file's.
  const members = json as Record<string, unknown>;
  for (const key of ["transform", "objects", "arcs"] as const) equal(JSON.stringify(parsed[key]), JSON.stringify(members[key]), `${key} re-serialises to the file's own JSON`);
  equal(parsed.objects.wards.geometries.length > 7000, true);
  equal(parsed.objects.nations?.geometries.length, 2);
});

test("the head parses without arcs, and is quick: it is what a runtime reads", () => {
  const text = readFileSync(new URL(`../${dataFilesOf(ADMINISTRATIVE).head}`, import.meta.url), "utf8");
  const start = performance.now();
  const head = Head.parse(JSON.parse(text));
  const ms = performance.now() - start;
  console.log(`Head.parse: ${ms.toFixed(0)} ms for ${text.length} bytes`);
  ok(!("arcs" in head));
  deepEqual(head.params?.tiers, [1000000, 300000, 100000, 400]);
  ok(ms < 2000, "a generous ceiling: the size of the head is the budget, not this number");
});

test("what is not a topology is refused where the data enters", () => {
  throws(() => Topology.parse({ type: "Topology", transform: { scale: [1, 1], translate: [0, 0] }, objects: {}, arcs: [[[1, 2, 3, 4]]] }), "a point has two or three numbers");
  throws(() => Topology.parse({ type: "Topology", objects: {}, arcs: [] }), "no transform: arcs would not be quantised");
  throws(() => Head.parse({ transform: { scale: [1, 1], translate: [0, 0] }, objects: { a: { type: "GeometryCollection", geometries: [{ type: "Point", coordinates: [0, 0] }] } } }), "only areas");
});
