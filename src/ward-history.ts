import { z } from "zod";
import { WardCode } from "./codes.ts";
import { GeographyVintage, sameVintage } from "./vintage.ts";

/**
 * What the code lifecycle of wards can answer. `undefined` means "we do not
 * know" (a vintage we hold no code list for), which is not the same as `false`.
 */
export interface WardHistory {
  existsIn(code: WardCode, vintage: GeographyVintage): boolean | undefined;
  /**
   * Whether Nomis's Census 2021 tables serve this ward code. Nomis uses the
   * 2022 wards but with exceptions (City of London, Isles of Scilly and one
   * split ward), so "in the 2022 wards" is necessary but not sufficient.
   */
  inNomis(code: WardCode): boolean | undefined;
}

/** How a ward changed between the first and the last vintage in the file. */
export const WardClass = z.enum(["unchanged", "renamed", "recoded", "new", "retired"]);
export type WardClass = z.infer<typeof WardClass>;

const Index = z.number().int().min(0);

/**
 * One ward that is not "stable". Written compactly: vintages are indexes into the
 * file's `vintages`, and anything that can be worked out is left out.
 */
const Entry = z
  .object({
    /**
     * Every name the code has had, in order of first appearance; one name is a plain string.
     * Omitted for a ward in `to` that never changed name: its name is in `data/england-wales.topo.json`.
     */
    names: z
      .union([
        z
          .string()
          .min(1)
          .transform((name) => [name]),
        z.array(z.string().min(1)).min(1),
      ])
      .optional(),
    /** Index of the first vintage the code is in. Omitted when 0. */
    first: Index.optional(),
    /** Index of the last vintage the code is in. Omitted when it is the last vintage. */
    last: Index.optional(),
    /** Indexes between `first` and `last` the code is absent from (rare). */
    missing: z.array(Index).readonly().optional(),
    /** Only written for `renamed` and `recoded`: the rest follows from `first` and `last` (see {@link classOf}). */
    class: z.enum(["renamed", "recoded"]).optional(),
    /** For `recoded`: the code in the latest vintage with the same unique name. Heuristic. */
    successor: WardCode.optional(),
    /** Written as `false` for a ward Nomis does not serve although it is in the 2022 wards. */
    nomis: z.literal(false).optional(),
  })
  .readonly();
export type WardHistoryEntry = z.infer<typeof Entry>;

/** `"E05009367-E05009387"` (inclusive, consecutive numbers) or a single code, as written in `stable`. */
const CodeRange = z.string().regex(/^[EW]05\d{6}(-[EW]05\d{6})?$/);

export function expandRanges(ranges: readonly string[]): WardCode[] {
  const codes: WardCode[] = [];
  for (const range of ranges) {
    const [start, end = start] = range.split("-") as [string, string?];
    const prefix = start.slice(0, 3);
    for (let n = Number(start.slice(3)); n <= Number(end!.slice(3)); n++) {
      codes.push(WardCode.parse(`${prefix}${String(n).padStart(6, "0")}`));
    }
  }
  return codes;
}

/** The inverse of {@link expandRanges}, for sorted unique codes. */
export function compactRanges(codes: readonly string[]): string[] {
  const out: string[] = [];
  let start: string | undefined;
  let prev: string | undefined;
  const flush = () => {
    if (start !== undefined) out.push(start === prev ? start : `${start}-${prev}`);
  };
  for (const code of codes) {
    const next = prev !== undefined && prev.slice(0, 3) === code.slice(0, 3) && Number(code.slice(3)) === Number(prev.slice(3)) + 1;
    if (!next) {
      flush();
      start = code;
    }
    prev = code;
  }
  flush();
  return out;
}

/** `data/geography/ward-history.json`. */
export const WardHistoryFile = z
  .object({
    /** Attribution from NOTICE.md; every output carries it. */
    attribution: z.array(z.string()).readonly(),
    /** Vintages ingested, oldest first. Entries refer to them by index. */
    vintages: z.array(GeographyVintage).min(1).readonly(),
    /** Classification compares `from` with `to`. */
    from: GeographyVintage,
    to: GeographyVintage,
    /** Codes in every vintage under one name, not in `wards`: ranges of consecutive codes. */
    stable: z
      .array(CodeRange)
      .readonly()
      .transform((ranges) => new Set(expandRanges(ranges))),
    /** Where Nomis's list came from: see `data/geography/nomis-wards-2022.json`. */
    nomis: z.object({ vintage: GeographyVintage, source: z.string(), checked: z.string() }).readonly().optional(),
    wards: z.record(WardCode, Entry).readonly(),
  })
  .readonly();
export type WardHistoryFile = z.infer<typeof WardHistoryFile>;

/** The class of a ward over the file's span. `undefined` for a code the file does not know. */
export function classOf(file: WardHistoryFile, code: WardCode): WardClass | undefined {
  if (file.stable.has(code)) return "unchanged";
  const entry = file.wards[code];
  if (entry === undefined) return undefined;
  if (entry.class !== undefined) return entry.class;
  const atFrom = (entry.first ?? 0) === 0;
  const atTo = entry.last === undefined;
  return atFrom && atTo ? "unchanged" : atTo ? "new" : "retired";
}

/** The `WardHistory` backed by the built file. Unknown vintages answer `undefined`. */
export function wardHistoryFrom(file: WardHistoryFile): WardHistory {
  const nomisIndex = file.nomis === undefined ? -1 : file.vintages.findIndex((v) => sameVintage(v, file.nomis!.vintage));
  const lastIndex = file.vintages.length - 1;
  const existsAt = (code: WardCode, index: number): boolean => {
    if (file.stable.has(code)) return true;
    const entry = file.wards[code];
    if (entry === undefined) return false;
    if (index < (entry.first ?? 0) || index > (entry.last ?? lastIndex)) return false;
    return !(entry.missing ?? []).includes(index);
  };
  return {
    existsIn(code, vintage) {
      const index = file.vintages.findIndex((known) => sameVintage(known, vintage));
      return index < 0 ? undefined : existsAt(code, index);
    },
    inNomis(code) {
      if (nomisIndex < 0) return undefined;
      return existsAt(code, nomisIndex) && file.wards[code]?.nomis !== false;
    },
  };
}

/** Parse the file's JSON text. */
export function parseWardHistory(json: string): WardHistoryFile {
  return WardHistoryFile.decode(JSON.parse(json));
}
