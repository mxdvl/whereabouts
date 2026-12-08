import { brotliDecompressSync } from "node:zlib";
import { z } from "zod";
import { YearMonthCodec } from "./temporal.ts";
import type { WardCode } from "./codes.ts";
import { postcodeParts, PostcodeRecord, type Postcode, type PostcodeLookup } from "./postcode.ts";

/** An object of strings, checked to be an object and no further: the Worker has 10 ms of CPU, and walking `wardAreas` (7,600 entries) with a schema on every cold start costs about 4 of them. The file is our own build output (`pipeline/postcodes.ts`, tested). */
const table = <T>() => z.custom<Record<string, T>>((value) => typeof value === "object" && value !== null && !Array.isArray(value));

const Manifest = z.object({
  vintage: YearMonthCodec,
  attribution: z.array(z.string()).readonly(),
  nations: table<string>(),
  regions: table<string>(),
  authorities: table<string>(),
  /** `E05009374: "E=312,IG=2"` */
  wardAreas: table<string>(),
  areas: table<unknown>(),
});

/** Binary search a sorted list of `postcode,...` lines. */
function search(lines: readonly string[], key: string): string | undefined {
  let low = 0;
  let high = lines.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const line = lines[mid]!;
    const candidate = line.slice(0, line.indexOf(","));
    if (candidate === key) return line;
    if (candidate < key) low = mid + 1;
    else high = mid - 1;
  }
  return undefined;
}

/** Raw bytes of one area's brotli file, or `undefined` if England and Wales have no such area. */
export type ReadArea = (area: string) => Uint8Array | undefined;

/**
 * Build a lookup from the manifest and a way to read area files. Each postcode
 * area (`E`, `EC`, `SW`...) is its own brotli file, decompressed on first use,
 * so a lookup costs one small file, not 1.6 million rows.
 */
export function postcodesFrom(manifestJson: unknown, read: ReadArea): PostcodeLookup {
  const manifest = Manifest.parse(manifestJson);
  // Decompressed areas: a few at a time (the biggest is ~100,000 lines), oldest out first, to stay inside a Worker's memory.
  const areas = new Map<string, readonly string[] | undefined>();
  const records = new Map<string, readonly PostcodeRecord[]>();
  const KEEP = 3;
  const remember = <T>(cache: Map<string, T>, key: string, value: T): T => {
    cache.delete(key);
    cache.set(key, value);
    while (cache.size > KEEP) cache.delete(cache.keys().next().value!);
    return value;
  };
  const wardAreas = new Map<string, ReadonlyMap<string, number>>();

  const load = (area: string): readonly string[] | undefined => {
    if (areas.has(area)) return remember(areas, area, areas.get(area));
    const bytes = read(area);
    return remember(areas, area, bytes && brotliDecompressSync(bytes).toString().trimEnd().split("\n"));
  };

  return {
    vintage: manifest.vintage,
    attribution: manifest.attribution,
    areas: Object.keys(manifest.areas).toSorted(),
    hierarchy: {
      nations: new Map(Object.entries(manifest.nations)),
      regions: new Map(Object.entries(manifest.regions)),
      authorities: new Map(Object.entries(manifest.authorities)),
    },
    inArea: (area) => {
      const known = records.get(area);
      // No schema per row: an area has up to 100,000 rows and the Worker 10 ms of CPU. The rows are our own build
      // output (`pipeline/postcodes.ts`); `find` still parses the one row it returns.
      return remember(
        records,
        area,
        known ??
          (load(area) ?? []).map((line): PostcodeRecord => {
            const [postcode, ward, latitude, longitude] = line.split(",") as [Postcode, WardCode, string, string];
            return { postcode, ward, latitude: Number(latitude), longitude: Number(longitude) };
          }),
      );
    },
    wardAreas: (ward) => {
      if (!wardAreas.has(ward)) {
        const pairs = (manifest.wardAreas[ward] ?? "")
          .split(",")
          .filter((pair) => pair !== "")
          .map((pair) => pair.split("=") as [string, string]);
        wardAreas.set(ward, new Map(pairs.map(([area, n]) => [area, Number(n)])));
      }
      return wardAreas.get(ward)!;
    },
    find: (postcode) => {
      const lines = load(postcodeParts(postcode).area);
      const line = lines && search(lines, postcode);
      return line === undefined ? undefined : PostcodeRecord.parse(line.split(","));
    },
  };
}
