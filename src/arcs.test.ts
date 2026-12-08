/** Packed arcs decode to exactly what topojson-client makes of the parsed JSON, at every tier. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { decodeGeometry, packedFromJson } from "./arcs.ts";
import { atTier } from "./tiers.ts";

/** topojson-client keeps a tier tag as a third coordinate; the packed decoder does not. */
const flat = (geometry: unknown): unknown => JSON.parse(JSON.stringify(geometry), (_, value: unknown) => (Array.isArray(value) && typeof value[0] === "number" ? value.slice(0, 2) : value));
const read = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}.topo.json`, import.meta.url), "utf8")) as Topology;

test("the ward topology decodes like topojson-client, at every tier", () => {
  const topology = read("england-wales");
  const packed = packedFromJson(topology);
  for (const tier of [undefined, 0, 1, 2, 3]) {
    const at = tier === undefined ? topology : atTier(topology, tier, 3);
    for (const [name, step] of [["wards", 41], ["authorities", 1], ["regions", 1], ["nations", 1]] as const) {
      const geometries = (topology.objects[name] as unknown as { geometries: { type: string }[] }).geometries;
      const decoded = (at.objects[name] as unknown as { geometries: unknown[] }).geometries;
      for (let i = 0; i < geometries.length; i += step) {
        assert.deepEqual(decodeGeometry(packed, geometries[i]!, tier), flat((feature(at, decoded[i] as never) as unknown as { geometry: unknown }).geometry), `${name} ${i} at tier ${tier}`);
      }
    }
  }
});

test("the postal topology decodes like topojson-client, at every tier, level by level", () => {
  const topology = read("postal");
  const packed = packedFromJson(topology);
  for (const tier of [0, 1, 2]) {
    const at = atTier(topology, tier, 2);
    for (const [name, step] of [["sectors", 37], ["districts", 5], ["areas", 1], ["land", 1]] as const) {
      const geometries = (topology.objects[name] as unknown as { geometries: { type: string }[] }).geometries;
      const decoded = (at.objects[name] as unknown as { geometries: unknown[] }).geometries;
      for (let i = 0; i < geometries.length; i += step) {
        assert.deepEqual(decodeGeometry(packed, geometries[i]!, tier), flat((feature(at, decoded[i] as never) as unknown as { geometry: unknown }).geometry), `${name} ${i} at tier ${tier}`);
      }
    }
  }
});
