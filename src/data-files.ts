/**
 * The registry of the built topology files in `data/`: the one place that names them. The pipeline (which writes
 * them), the loaders (`src/node.ts`), the Worker's module rules (`worker/modules.d.ts`, `wrangler.jsonc`), the npm
 * package (`files` in package.json) and the tests agree through it; `src/data-files.test.ts` checks that they do.
 * Paths are relative to the repository root. No `node:*` imports.
 *
 * One topology is three files:
 *   `<base>.topo.json`  the TopoJSON, readable, the pipeline's source and what tests compare against
 *   `<base>.head.txt`   the TopoJSON without its `arcs` (transform, objects, properties)
 *   `<base>.arcs.bin`   the arcs as varint bytes (`src/arcs.ts`)
 * What a runtime loads is the last two; it never parses the 900,000 points of the wards into objects.
 *
 * Why the head ends in `.txt` and not `.json`: wrangler bundles a `.json` import as a JavaScript object literal that
 * is evaluated when the Worker starts, and a 2 MB literal did exceed the startup CPU limit ("Script startup exceeded
 * CPU time limit"). A `.txt` import is a string, parsed on first use, and `src/worker-budget.test.ts` keeps big
 * `.json` imports out of the Worker. Do not rename it to `.json`.
 */

export const SUFFIXES = { topology: ".topo.json", head: ".head.txt", arcs: ".arcs.bin" } as const;

/** The administrative topology: wards, authorities, regions and nations over the same arcs. */
export const ADMINISTRATIVE = "england-wales";
/** The postal topologies, one per level, each its own file (until the tiered postal topology of issue 55 replaces them). */
export const POSTAL_LEVELS = ["sectors", "districts", "areas"] as const;

/** The base (no suffix) of a topology under `data/`: `england-wales`, `postal/sectors`... */
export const POSTAL_BASE = (level: (typeof POSTAL_LEVELS)[number]): string => `postal/${level}`;

/** Every topology the `pack` step packs, as bases under `data/`. */
export const TOPOLOGY_BASES: readonly string[] = [ADMINISTRATIVE, ...POSTAL_LEVELS.map(POSTAL_BASE)];

export type TopologyFiles = Readonly<Record<keyof typeof SUFFIXES, string>>;

/** The three files of a topology, relative to `data/`. */
export const filesOf = (base: string): TopologyFiles => ({
  topology: `${base}${SUFFIXES.topology}`,
  head: `${base}${SUFFIXES.head}`,
  arcs: `${base}${SUFFIXES.arcs}`,
});

/** The same, relative to the repository root. */
export const dataFilesOf = (base: string): TopologyFiles => {
  const files = filesOf(base);
  return { topology: `data/${files.topology}`, head: `data/${files.head}`, arcs: `data/${files.arcs}` };
};

/** The files the npm package ships for the administrative topology (the runtime pair, not the `.topo.json`). */
export const SHIPPED = [dataFilesOf(ADMINISTRATIVE).head, dataFilesOf(ADMINISTRATIVE).arcs] as const;
