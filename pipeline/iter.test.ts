import { deepEqual as assertEquals, rejects } from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { mapOrdered } from "./iter.ts";

test("mapOrdered keeps input order, with bounded concurrency", async () => {
  let running = 0;
  let peak = 0;
  const results = await Array.fromAsync(
    mapOrdered(
      [30, 1, 20, 1, 10],
      async (ms) => {
        peak = Math.max(peak, ++running);
        await setTimeout(ms);
        running--;
        return ms;
      },
      3,
    ),
  );
  assertEquals(results, [30, 1, 20, 1, 10]);
  assertEquals(peak, 3);
});

test("mapOrdered surfaces errors", async () => {
  await rejects(
    Array.fromAsync(
      mapOrdered(
        [1, 2],
        async (n) => {
          if (n === 2) throw new Error("boom");
          return n;
        },
        2,
      ),
    ),
    /boom/,
  );
});
