import { deepEqual as assertEquals, throws } from "node:assert/strict";
import { test } from "node:test";
import { Dataset, encodeDataset, IndicatorStore, parseDatasets } from "./datasets.ts";

const record = {
  id: "demo",
  title: "Demo",
  publisher: "ONS",
  source: { url: "https://www.nomisweb.co.uk/", tables: [{ table: "TS001", id: "NM_2021_1", title: "Usual residents" }] },
  sourceGeography: "OA21",
  outputGeography: "WD26",
  aggregatedTo: ["LAD26"],
  vintage: "2021-03-21",
  method: "oa21-sum-to-wd26",
  lookup: { id: "OA21_WD26_LAD26_EW_LU", url: "https://www.ons.gov.uk/methodology/geography/licences" },
  lookupVintage: "2026-05",
  fetchedAt: "2026-12-05T10:00:00Z",
  licence: { name: "OGL v3.0", url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" },
  attribution: ["Source: Office for National Statistics licensed under the Open Government Licence v.3.0"],
  smallNumbers: { denominatorBelow: 100, percentDecimals: 0 },
  caveats: [],
  data: { file: "indicators/demo.json", areas: 1, columns: ["residents"], noData: [], sha256: "0".repeat(64) },
  indicators: [
    {
      key: "population",
      label: "Usual residents",
      unit: "count",
      components: [{ column: "residents", label: "Residents" }],
      denominator: null,
      higherIs: "neutral",
      caveats: [],
    },
  ],
};

test("a dataset parses to Temporal values and encodes back unchanged", () => {
  const dataset = Dataset.parse(record);
  assertEquals(dataset.vintage.toString(), "2021-03-21");
  assertEquals(dataset.lookupVintage?.toString(), "2026-05");
  assertEquals(dataset.fetchedAt.toString(), "2026-12-05T10:00:00Z");
  assertEquals(encodeDataset(dataset).fetchedAt, "2026-12-05T10:00:00Z");
  assertEquals(JSON.parse(JSON.stringify(encodeDataset(dataset))), record);
});

test("the registry finds datasets and indicators, and rejects duplicates", () => {
  const index = parseDatasets({ datasets: [record] });
  assertEquals(index.get("demo")?.title, "Demo");
  assertEquals(index.indicator("population")?.dataset.id, "demo");
  assertEquals(index.get("nope"), undefined);
  throws(() => parseDatasets({ datasets: [record, record] }), /Duplicate dataset id/);
  throws(() => parseDatasets({ datasets: [record, { ...record, id: "other" }] }), /in two datasets/);
});

test("an indicator that names an unknown column is rejected", () => {
  const bad = { ...record, indicators: [{ ...record.indicators[0], denominator: "missing" }] };
  throws(() => Dataset.parse(bad), /unknown column missing/);
});

test("ids and keys have a fixed shape", () => {
  throws(() => Dataset.parse({ ...record, id: "Census-2021" }));
  throws(() => Dataset.parse({ ...record, attribution: [] }));
});

test("the indicator store allows null (no data) but not negatives or ragged columns", () => {
  const ok = { dataset: "demo", codes: ["E05009374", "E05009289"], columns: { residents: [12310, null] } };
  assertEquals(Object.values(IndicatorStore.parse(ok).columns), [[12310, null]]);
  throws(() => IndicatorStore.parse({ ...ok, columns: { residents: [-1, null] } }));
  throws(() => IndicatorStore.parse({ ...ok, columns: { residents: [1] } }), /1 values for 2 areas/);
  throws(() => IndicatorStore.parse({ ...ok, codes: ["E05009374", "E05009374"] }), /duplicate/);
});
