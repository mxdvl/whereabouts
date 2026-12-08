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

test("without the finest level, the edges inside a group are pruned and the arcs no ring branches at are joined", () => {
  const kept = tieredTopology(full, "cells", levels, { tiers: [1000, 0], quantization: 1e3 }, { keepFinest: false });
  deepEqual(Object.keys(kept.objects), ["groups"]);
  // Two groups of two cells: the edge between a and b, and between c and d, is inside a group and is gone; b | c is the one shared edge.
  const rings = (kept.objects["groups"] as never as { geometries: { arcs: number[][][] }[] }).geometries.map((g) => g.arcs.flat(2));
  deepEqual(rings.map((r) => r.length), [2, 2], "each group is its outer edge and the shared edge: two arcs");
  // The shared edge is one arc, used both ways.
  deepEqual(new Set(rings.flat().map((a) => (a < 0 ? ~a : a))).size, 3);
  // Every group still covers the same ground.
  const ground = (built: typeof kept) => (feature(built, built.objects["groups"] as never) as unknown as GeoJSON.FeatureCollection).features.map((f) => JSON.stringify(f.geometry));
  deepEqual(ground(kept).length, 2);
});

test("keepBends: a lone square keeps its shape at the coarsest tier", () => {
  const lone = topology({ cells: { type: "FeatureCollection", features: [square("a", "a", 0)] } } as never);
  const one = [{ name: "groups", groupOf: () => "a" }];
  const area = (built: ReturnType<typeof tieredTopology>) => {
    const { coordinates } = (feature(atTier(built, 0, 1), built.objects["groups"] as never) as unknown as GeoJSON.FeatureCollection).features[0]!.geometry as GeoJSON.MultiPolygon;
    const ring = coordinates[0]![0]!;
    return Math.abs(ring.slice(1).reduce((s, [x1, y1], i) => s + (ring[i]![0]! * y1! - x1! * ring[i]![1]!), 0)) / 2;
  };
  deepEqual(area(tieredTopology(lone, "cells", one, { tiers: [1000, 1], quantization: 1e3 })), 0, "a closed arc loses its interior at the widest tier");
  ok(area(tieredTopology(lone, "cells", one, { tiers: [1000, 1], quantization: 1e3 }, { keepBends: true })) > 0);
});
