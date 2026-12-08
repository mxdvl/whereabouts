// Prints the heap (MB) the geography adds once loaded. Run with `node --expose-gc`; used by src/worker-budget.test.ts.
import { loadOutlines, loadWards } from "../src/node.ts";

const heap = (): number => {
  (globalThis as unknown as { gc: () => void }).gc();
  return process.memoryUsage().heapUsed / 1e6;
};
const before = heap();
const wards = loadWards();
const outlines = loadOutlines();
for (const level of ["nation", "region", "authority"] as const) outlines.all(level);
wards.intersecting({ minE: 0, minN: 0, maxE: 1e7, maxN: 1e7 });
wards.outline(wards.wards[0]!.code);
console.log(JSON.stringify({ addedMB: heap() - before }));
