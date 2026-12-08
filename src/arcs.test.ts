/** Packed arcs decode to exactly what topojson-client makes of the parsed JSON, at every tier. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { feature } from "topojson-client";
import type { Topology } from "topojson-specification";
import { dataFilesOf } from "./data-files.ts";
import { decodeGeometry, packedFromJson } from "./arcs.ts";
import { atTier } from "./tiers.ts";

/** topojson-client keeps a tier tag as a third coordinate; the packed decoder does not. */
const flat = (geometry: unknown): unknown => JSON.parse(JSON.stringify(geometry), (_, value: unknown) => (Array.isArray(value) && typeof value[0] === "number" ? value.slice(0, 2) : value));
const read = (name: string) => JSON.parse(readFileSync(new URL(`../${dataFilesOf(name).topology}`, import.meta.url), "utf8")) as Topology;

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

test("a postal topology decodes like topojson-client", () => {
  const topology = read("postal/areas");
  const packed = packedFromJson(topology);
  for (const g of (topology.objects["areas"] as unknown as { geometries: never[] }).geometries) {
    assert.deepEqual(decodeGeometry(packed, g), (feature(topology, g) as unknown as { geometry: unknown }).geometry);
  }
});

test("the packed arcs hold every point of every arc of the administrative topology, with its tier tag, exactly", () => {
  const topology = read("england-wales");
  const { arcs } = packedFromJson(topology);
  assert.equal(arcs.count, topology.arcs.length);
  const tiers = new Set<number | undefined>();
  topology.arcs.forEach((arc, k) => {
    let at = arcs.offsets[k]!;
    const end = arcs.offsets[k + 1]!;
    const read = (): number => {
      let byte = arcs.data[at++]!;
      let value = byte & 0x7f;
      for (let factor = 128; byte >= 0x80; factor *= 128) {
        byte = arcs.data[at++]!;
        value += (byte & 0x7f) * factor;
      }
      return value;
    };
    const unzig = (n: number) => (n % 2 === 0 ? n / 2 : -(n + 1) / 2);
    const back: number[][] = [];
    while (at < end) {
      const lead = read();
      const tag = lead % 4;
      back.push([unzig(Math.floor(lead / 4)), unzig(read()), ...(tag === 0 ? [] : [tag - 1])]);
      tiers.add(tag === 0 ? undefined : tag - 1);
    }
    assert.deepEqual(back, arc.map((point) => [...point]), `arc ${k}`);
  });
  assert.deepEqual([...tiers].filter((t) => t !== undefined).toSorted(), [0, 1, 2], "every tier tag occurs: nation, region and authority detail; wards keep the rest");
});
