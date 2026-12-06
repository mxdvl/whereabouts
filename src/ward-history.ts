import { z } from "zod";
import { WardCode } from "./codes.ts";
import { GeographyVintage, sameVintage } from "./vintage.ts";

/**
 * What the code lifecycle of wards can answer. `undefined` means "we do not
 * know" (a vintage we hold no code list for), which is not the same as `false`.
 */
export interface WardHistory {
  existsIn(code: WardCode, vintage: GeographyVintage): boolean | undefined;
}

/** How a ward changed between the first and the last vintage in the file. */
export const WardClass = z.enum(["unchanged", "renamed", "recoded", "new", "retired"]);
export type WardClass = z.infer<typeof WardClass>;

const Entry = z
  .object({
    /** Every name the code has had, in order of first appearance. One name is written as a plain string. */
    names: z.union([z.string().min(1).transform((name) => [name]), z.array(z.string().min(1)).min(1)]),
    /** Omitted when it is the file's first vintage. */
    first: GeographyVintage.optional(),
    /** Omitted when it is the file's `to` vintage. */
    last: GeographyVintage.optional(),
    /** Vintages between `first` and `last` the code is absent from (rare). */
    missing: z.array(GeographyVintage).readonly().optional(),
    /** Lifecycle class against the file's `from` and `to` vintages. */
    class: WardClass.default("unchanged"),
    /** For `recoded`: the code in the latest vintage with the same unique name. Heuristic. */
    successor: WardCode.optional(),
    /** True when `class` or `successor` rests on a name match, not on proof. */
    inferred: z.boolean().optional(),
  })
  .readonly();
export type WardHistoryEntry = z.infer<typeof Entry>;

/** `data/geography/ward-history.json`. */
export const WardHistoryFile = z
  .object({
    /** Attribution from NOTICE.md; every output carries it. */
    attribution: z.array(z.string()).readonly(),
    /** Vintages ingested, oldest first. */
    vintages: z.array(GeographyVintage).min(1).readonly(),
    /** Classification compares `from` with `to`. */
    from: GeographyVintage,
    to: GeographyVintage,
    wards: z.record(WardCode, Entry).readonly(),
  })
  .readonly();
export type WardHistoryFile = z.infer<typeof WardHistoryFile>;

/** The `WardHistory` backed by the built file. Unknown vintages answer `undefined`. */
export function wardHistoryFrom(file: WardHistoryFile): WardHistory {
  const firstVintage = file.vintages[0]!;
  return {
    existsIn(code, vintage) {
      if (!file.vintages.some((known) => sameVintage(known, vintage))) return undefined;
      const entry = file.wards[code];
      if (entry === undefined) return false;
      if (Temporal.PlainYearMonth.compare(vintage, entry.first ?? firstVintage) < 0) return false;
      if (Temporal.PlainYearMonth.compare(vintage, entry.last ?? file.to) > 0) return false;
      return !(entry.missing ?? []).some((gap) => sameVintage(gap, vintage));
    },
  };
}

/** Parse the file's JSON text. */
export function parseWardHistory(json: string): WardHistoryFile {
  return WardHistoryFile.decode(JSON.parse(json));
}
