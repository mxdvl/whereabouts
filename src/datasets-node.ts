/** Node-only: read the dataset registry and indicator files from disk. */
import { readFileSync } from "node:fs";
import { type DatasetIndex, IndicatorStore, parseDatasets } from "./datasets.ts";

const dataDir = () => new URL("../data/", import.meta.url);

let loaded: DatasetIndex | undefined;

/** Load and parse `data/datasets.json` once. */
export function loadDatasets(): DatasetIndex {
  return (loaded ??= parseDatasets(JSON.parse(readFileSync(new URL("datasets.json", dataDir()), "utf8"))));
}

/** Load the counts of one dataset, by its `data.file`. */
export function loadIndicatorStore(file: string): IndicatorStore {
  return IndicatorStore.parse(JSON.parse(readFileSync(new URL(file, dataDir()), "utf8")));
}
