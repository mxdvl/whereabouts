import { fileURLToPath } from "node:url";

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

/** Fetched and intermediate files. Gitignored; see GLOSSARY.md "Cache". */
export const CACHE_DIR = here("../data/cache/");
/** Built, committed output. See GLOSSARY.md "Built data". */
export const DATA_DIR = here("../data/");
