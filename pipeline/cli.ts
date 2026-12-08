#!/usr/bin/env node
import { parseArgs } from "node:util";
import { type Cached, fetchPolicy } from "./cache.ts";
import { fetchOutputAreas } from "./oa.ts";
import { packAll } from "./pack.ts";
import { buildPostal } from "./postal.ts";
import { buildCensus } from "./census.ts";
import { buildPostcodes } from "./postcodes.ts";
import { buildWards } from "./topology.ts";
import { buildWardHistoryFile } from "./ward-history.ts";
import { fetchWards } from "./wards.ts";

const USAGE = `Usage: node pipeline/cli.ts <step...> [--fetch] [--refetch]

Steps:
  wards   fetch ward boundaries (England and Wales, latest vintage)
  topology   build data/england-wales.topo.json from the cached wards (offline)
  postcodes  build data/postcodes/ from the cached NSPL (offline)
  census     Census 2021 at OA21 (Nomis, about 1,200 requests, one-off with --fetch), summed to
             wards, authorities and nations: data/indicators/census-2021.json and data/datasets.json
  ward-history  fetch nine small ward code lists (about 3 MB, 54 requests) and build
             data/geography/ward-history.json: which ward codes exist in which vintage
  pack       write the packed runtime files (.head.json, .arcs.bin) next to each built .topo.json (offline; topology and postal do it too)
  oa         fetch the Output Area boundaries (OA21, generalised; about 55 to 85 MB). Needs --fetch, once
  postal     assign each Output Area to its majority sector and dissolve data/postal.topo.json: one tiered topology of sectors, districts, areas and land (offline, needs the cached NSPL and oa)

Offline by default. A step whose input is not cached fails and says so.
  --fetch     download what is missing (never touches existing files)
  --refetch   replace files that already exist (implies --fetch)`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    fetch: { type: "boolean", default: false },
    refetch: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const policy = fetchPolicy(values);

const STEPS = {
  wards: () => fetchWards(policy),
  topology: () => buildWards(),
  postcodes: () => buildPostcodes(),
  census: () => buildCensus(policy),
  "ward-history": () => buildWardHistoryFile(policy),
  oa: () => fetchOutputAreas(policy),
  postal: () => buildPostal(),
  pack: () => packAll(),
} as const satisfies Record<string, () => Promise<Cached>>;

function report(name: string, { path, meta, fetched }: Cached) {
  const mb = (meta.bytes / 1e6).toFixed(1);
  console.log(`${name}: ${fetched ? "wrote/fetched" : "cached"} ${path} (${mb} MB, ${meta.service}, ${meta.fetchedAt})`);
}

const isStep = (name: string): name is keyof typeof STEPS => name in STEPS;

if (values.help || positionals.length === 0) {
  console.log(USAGE);
} else {
  for (const name of positionals) {
    if (!isStep(name)) {
      console.error(`Unknown step "${name}"\n\n${USAGE}`);
      process.exit(2);
    }
    try {
      report(name, await STEPS[name]());
    } catch (error) {
      console.error(`${name}: ${error instanceof Error ? error.message : error}`);
      process.exit(1);
    }
  }
}
