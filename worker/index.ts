// Temporal first: later modules use it at load time. Workers don't ship it yet.
import "temporal-polyfill/global";

import regular from "../fonts/IBMPlexSans-Regular.ttf";
import bold from "../fonts/IBMPlexSans-Bold.ttf";
// The ward index without a single shape (worker/generate.ts writes it): names, parents, neighbours, search.
import wardsIndex from "./wards-index.txt";
import manifest from "../data/postcodes/manifest.json" with { type: "json" };
import { AREAS } from "./postcode-files.ts";
import { createApp } from "./app.ts";

// The Worker answers only what no static asset does; see worker/app.ts.
export default createApp({
  regular,
  bold,
  wardsIndex,
  manifest,
  read: (area) => {
    const bytes = AREAS[area];
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  },
});
