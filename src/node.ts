/**
 * Node-only: read the built data from disk. Everything else in src/ is
 * runtime-agnostic; Workers bundle the data instead (see worker/index.ts).
 */
import { readFileSync } from "node:fs";
import type { PostcodeLookup } from "./postcode.ts";
import { parseOutlines, type Outlines } from "./outlines.ts";
import { postcodesFrom, type ReadArea } from "./postcodes.ts";
import { parseWards, type WardIndex } from "./wards.ts";

/** Files sit beside the ward data, one level above both `src/` and `dist/`. */
const postcodesDir = () => new URL("../data/postcodes/", import.meta.url);
const wardsFile = () => new URL("../data/wards.topojson", import.meta.url);

/** Open the postcode files on disk (Node). */
export function openPostcodes(dir: URL = postcodesDir()): PostcodeLookup {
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

let loaded: WardIndex | undefined;

/** Load and parse the built ward data once. */
export function loadWards(): WardIndex {
  return (loaded ??= parseWards(JSON.parse(readFileSync(wardsFile(), "utf8"))));
}

let outlines: Outlines | undefined;

/** Load the dissolved authority, region and nation outlines once. */
export function loadOutlines(): Outlines {
  const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../data/outlines/${name}.topojson`, import.meta.url), "utf8"));
  return (outlines ??= parseOutlines({ nations: read("nations"), regions: read("regions"), authorities: read("authorities") }));
}
