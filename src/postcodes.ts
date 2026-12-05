import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { z } from "zod";
import { WardCode } from "./codes.ts";
import { YearMonthCodec } from "./temporal.ts";

/** A full postcode in canonical form: upper case, one space, e.g. `E9 5QT`. */
export const Postcode = z
  .string()
  .regex(/^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$/)
  .brand<"Postcode">();
export type Postcode = z.infer<typeof Postcode>;

/** Parse whatever a person typed (`e95qt`, ` E9  5QT `) into a {@link Postcode}. */
export function parsePostcode(input: string): Postcode | undefined {
  const compact = input.toUpperCase().replace(/\s+/g, "");
  if (compact.length < 5 || compact.length > 7) return undefined;
  const parsed = Postcode.safeParse(`${compact.slice(0, -3)} ${compact.slice(-3)}`);
  return parsed.success ? parsed.data : undefined;
}

/** GLOSSARY.md: unit `E9 5QT`, sector `E9 5`, district `E9`, area `E`. */
export const postcodeParts = (postcode: Postcode) => ({
  sector: postcode.slice(0, -2),
  district: postcode.slice(0, postcode.indexOf(" ")),
  area: /^[A-Z]+/.exec(postcode)![0],
});

/** One postcode: its ward and where it is, to 5 decimal places (about 1 m). */
export const PostcodeRecord = z
  .tuple([Postcode, WardCode, z.coerce.number(), z.coerce.number()])
  .transform(([postcode, ward, latitude, longitude]) => ({ postcode, ward, latitude, longitude }))
  .readonly();
export type PostcodeRecord = z.infer<typeof PostcodeRecord>;

const Manifest = z.object({
  vintage: YearMonthCodec,
  attribution: z.array(z.string()).readonly(),
});

export type PostcodeLookup = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  /** `undefined` if the postcode is not a live England or Wales postcode. */
  find: (postcode: Postcode) => PostcodeRecord | undefined;
}>;

/** Files sit beside the ward data, one level above both `src/` and `dist/`. */
/** A function: `import.meta.url` is not a valid URL on Workers, which never call it. */
const defaultDir = () => new URL("../data/postcodes/", import.meta.url);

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

/** Open the postcode files on disk (Node). */
export function openPostcodes(dir: URL = defaultDir()): PostcodeLookup {
  const read: ReadArea = (area) => {
    try {
      return readFileSync(new URL(`${area}.csv.br`, dir));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  };
  return postcodesFrom(JSON.parse(readFileSync(new URL("manifest.json", dir), "utf8")), read);
}
