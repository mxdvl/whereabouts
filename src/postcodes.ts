import { brotliDecompressSync } from "node:zlib";
import { z } from "zod";
import { YearMonthCodec } from "./temporal.ts";
import { postcodeParts, PostcodeRecord, type PostcodeLookup } from "./postcode.ts";

const Manifest = z.object({
  vintage: YearMonthCodec,
  attribution: z.array(z.string()).readonly(),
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
  const areas = new Map<string, readonly string[] | undefined>();

  const load = (area: string): readonly string[] | undefined => {
    if (!areas.has(area)) {
      const bytes = read(area);
      areas.set(area, bytes && brotliDecompressSync(bytes).toString().trimEnd().split("\n"));
    }
    return areas.get(area);
  };

  return {
    vintage: manifest.vintage,
    attribution: manifest.attribution,
    find: (postcode) => {
      const lines = load(postcodeParts(postcode).area);
      const line = lines && search(lines, postcode);
      return line === undefined ? undefined : PostcodeRecord.parse(line.split(","));
    },
  };
}
