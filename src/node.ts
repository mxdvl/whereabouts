/**
 * Node-only: read the built data from disk. Everything else in src/ is
 * runtime-agnostic; Workers bundle the data instead (see worker/index.ts).
 */
import { readFileSync } from "node:fs";
import { dataFilesOf, ADMINISTRATIVE } from "./data-files.ts";
import { openPacked, type Packed } from "./arcs.ts";
import type { PostcodeLookup } from "./postcode.ts";
import { decodePostal, type PostalShapes } from "./postal-map.ts";
import { parseOutlines, type Outlines } from "./outlines.ts";
import { postcodesFrom, type ReadArea } from "./postcodes.ts";
import { parseWards, type WardShapes } from "./ward-shapes.ts";

/** Files sit beside the ward data, one level above both `src/` and `dist/`. */
const postcodesDir = () => new URL("../data/postcodes/", import.meta.url);
/** Read the head and the arcs of a topology (`src/data-files.ts`, `src/arcs.ts`), written by `pipeline/pack.ts`. */
const readPacked = (base: string): Packed => {
  const { head, arcs } = dataFilesOf(base);
  return openPacked(readFileSync(new URL(`../${head}`, import.meta.url), "utf8"), readFileSync(new URL(`../${arcs}`, import.meta.url)));
};
const wardsPacked = () => readPacked(ADMINISTRATIVE);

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

let loaded: WardShapes | undefined;

/** Load and parse the built ward data once. */
export function loadWards(): WardShapes {
  return (loaded ??= parseWards(wardsPacked()));
}

let outlines: Outlines | undefined;

/** Load the authority, region and nation outlines (they share the ward topology file) once. */
export function loadOutlines(): Outlines {
  return (outlines ??= parseOutlines(wardsPacked()));
}

let postal: PostalShapes | undefined;

/** Load the postal shapes (sectors, districts, areas) once; `undefined` if `data/postal/` was not built. */
export function loadPostal(): PostalShapes | undefined {
  if (postal !== undefined) return postal;
  try {
    const read = (name: string): Packed => readPacked(`postal/${name}`);
    return (postal = decodePostal({ sectors: read("sectors"), districts: read("districts"), areas: read("areas") }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}
