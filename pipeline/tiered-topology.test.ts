import { deepEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import { feature } from "topojson-client";
import { topology } from "topojson-server";
import { atTier } from "../src/tiers.ts";
import { tieredTopology } from "./tiered-topology.ts";

// Four unit squares in a row, A B | C D, with a collinear point on every top edge, which the finest tier alone keeps.
const square = (code: string, group: string, x: number) => ({
  type: "Feature" as const,
  properties: { code, group },
  geometry: { type: "Polygon" as const, coordinates: [[[x, 0], [x + 10, 0], [x + 10, 10], [x + 5, 10], [x, 10], [x, 0]]] },
});
const full = topology({ cells: { type: "FeatureCollection", features: [square("a", "ab", 0), square("b", "ab", 10), square("c", "cd", 20), square("d", "cd", 30)] } } as never);
const levels = [{ name: "groups", groupOf: (p: Readonly<Record<string, unknown>>) => String(p["group"]), parentOf: () => "all" }];

test("parents reuse the arcs of their children, in a deterministic order", () => {
  const built = tieredTopology(full, "cells", levels, { tiers: [1000, 0], quantization: 1e3 });
  deepEqual(tieredTopology(full, "cells", levels, { tiers: [1000, 0], quantization: 1e3 }), built);
  const groups = feature(built, built.objects["groups"] as never) as unknown as GeoJSON.FeatureCollection;
  deepEqual(groups.features.map((f) => f.properties), [{ code: "ab", parent: "all" }, { code: "cd", parent: "all" }]);
  const arcs = (name: string) => new Set(JSON.stringify((built.objects[name] as never as { geometries: { arcs: unknown }[] }).geometries.map((g) => g.arcs)).match(/\d+/g));
  for (const arc of arcs("groups")) ok(arcs("cells").has(arc));
});

test("a coarse tier keeps fewer points than the finest", () => {
  const built = tieredTopology(full, "cells", levels, { tiers: [1000, 0], quantization: 1e3 });
  const count = (tier: number) => atTier(built, tier, 1).arcs.reduce((n, arc) => n + arc.length, 0);
  ok(count(0) < count(1));
});
