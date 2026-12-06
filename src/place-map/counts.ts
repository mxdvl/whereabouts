import type { PostcodeRecord } from "../postcode.ts";

/** How many postcodes fall in each ward. */
export function countByWard(records: readonly PostcodeRecord[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { ward } of records) counts.set(ward, (counts.get(ward) ?? 0) + 1);
  return counts;
}
