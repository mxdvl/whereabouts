import { deepEqual as assertEquals, throws } from "node:assert/strict";
import { test } from "node:test";
import { Dataset, encodeDataset, type FieldPath, fieldValue, IndicatorStore, parseDatasets } from "./datasets.ts";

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
  data: { file: "indicators/demo.json", areas: 1, fields: ["population.total"], noData: [], sha256: "0".repeat(64) },
  indicators: [
    {
      key: "population",
      label: "Usual residents",
      unit: "count",
      components: [{ field: "population.total", label: "Residents" }],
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

test("an indicator that names an unknown field is rejected", () => {
  const bad = { ...record, indicators: [{ ...record.indicators[0], denominator: "health.missing" }] };
  throws(() => Dataset.parse(bad), /unknown field health.missing/);
});

test("ids and keys have a fixed shape", () => {
  throws(() => Dataset.parse({ ...record, id: "Census-2021" }));
  throws(() => Dataset.parse({ ...record, attribution: [] }));
});

test("dataset ids allow hyphens, not leading or doubled ones", () => {
  Dataset.parse({ ...record, id: "census-2021" });
  throws(() => Dataset.parse({ ...record, id: "-census" }));
  throws(() => Dataset.parse({ ...record, id: "census--2021" }));
});

test("the indicator store is nested per area, with no nulls and no negatives", () => {
  const ok = { dataset: "census-2021", areas: { E05009374: { population: { total: 12310 } } } };
  assertEquals(fieldValue(IndicatorStore.parse(ok), "E05009374", "population.total" as FieldPath), 12310);
  assertEquals(fieldValue(IndicatorStore.parse(ok), "E05009289", "population.total" as FieldPath), undefined);
  throws(() => IndicatorStore.parse({ ...ok, areas: { E05009374: { population: { total: null } } } }));
  throws(() => IndicatorStore.parse({ ...ok, areas: { E05009374: { population: { total: -1 } } } }));
});
