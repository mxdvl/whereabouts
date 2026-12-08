import type { WardCode } from "./codes.ts";
import type { Ward } from "./ward.ts";
import type { Columns } from "./ward-columns.ts";

/** The wards without their shapes: names, neighbours and search. All the Worker holds (shapes are `ward-shapes.ts`, build-time only). */
export type WardIndex = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  wards: readonly Ward[];
  get: (code: WardCode) => Ward | undefined;
  search: (query: string, authority?: string) => readonly Ward[];
}>;

/** A rectangle in BNG metres. */
export type Bounds = Readonly<{ minE: number; minN: number; maxE: number; maxN: number }>;

/** Lowercase, no accents or punctuation, `&` as `and`: "St. Mary's" ~ "st marys". */
export function normalise(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll("&", " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * The wards' names and neighbours as text, with no geometry, for the Worker (`worker/generate.ts` writes it): columns, with
 * neighbours as positions and authorities in a table of their own, about 0.6 MB. It is our own build output, so the Worker
 * reads it with `JSON.parse` and ONE type assertion in `parseWardIndex`, no schema and no normalising (the Worker has 10 ms of
 * CPU and a cold start reads this first). The guarantee is in two steps: the assertion lives in that one place, and
 * `src/ward-columns.test.ts` validates the real output with the zod schema in `ward-columns.ts` (shapes, lengths, index
 * ranges), so the assertion cannot drift from what is built.
 */
export function wardIndexText(index: WardIndex): string {
  const lads = [...new Map(index.wards.map((w) => [w.lad, w.ladName] as const))];
  const position = new Map(index.wards.map((w, i) => [w.code, i]));
  const ladAt = new Map(lads.map(([code], i) => [code, i]));
  return JSON.stringify({
    vintage: index.vintage.toString(),
    attribution: index.attribution,
    lads,
    codes: index.wards.map((w) => w.code),
    names: index.wards.map((w) => w.name),
    cy: index.wards.map((w) => w.nameCy ?? ""),
    lad: index.wards.map((w) => ladAt.get(w.lad)!),
    neighbours: index.wards.map((w) => w.neighbours.map((code) => position.get(code)!)),
  } satisfies Columns);
}

/** Index the text of `wardIndexText`. */
export function parseWardIndex(text: string): WardIndex {
  // The one assertion: `ward-columns.test.ts` validates the built text with the schema, so this is checked in CI, not at runtime.
  const file = JSON.parse(text) as Columns;
  const wards = file.codes.map((code, i): Ward => {
    const [lad, ladName] = file.lads[file.lad[i]!]!;
    const nameCy = file.cy[i]!;
    return {
      code: code as Ward["code"],
      name: file.names[i]!,
      nameCy: nameCy === "" ? undefined : nameCy,
      lad: lad as Ward["lad"],
      ladName,
      neighbours: file.neighbours[i]!.map((n) => file.codes[n]! as Ward["code"]),
    };
  });
  return indexOf(Temporal.PlainYearMonth.from(file.vintage), file.attribution, wards);
}

/** The search index over parsed wards (shared by both ways of loading them). */
export function indexOf(vintage: Temporal.PlainYearMonth, attribution: readonly string[], wards: readonly Ward[]): WardIndex {
  const byCode = new Map(wards.map((ward, i) => [ward.code, i]));
  // Normalised on the first search, not on load: most requests never search.
  let keys: readonly Readonly<{ names: readonly string[]; authority: string }>[] | undefined;
  const keysOf = () =>
    (keys ??= wards.map((ward) => ({
      names: [ward.name, ward.nameCy].filter((n) => n !== undefined).map(normalise),
      authority: normalise(ward.ladName),
    })));
  return {
    vintage,
    attribution,
    wards,
    get: (code) => wards[byCode.get(code) ?? -1],
    search: (query, authority) => {
      const q = normalise(query);
      if (q === "") return [];
      const a = authority === undefined ? undefined : normalise(authority);
      const k = keysOf();
      const inAuthority = (i: number) => a === undefined || k[i]!.authority.includes(a);
      const hits = (matches: (name: string) => boolean) => wards.filter((_, i) => inAuthority(i) && k[i]!.names.some(matches));
      const exact = hits((name) => name === q);
      return exact.length > 0 ? exact : hits((name) => name.includes(q));
    },
  };
}
