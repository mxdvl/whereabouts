/**
 * The dataset registry: what every enrichment dataset is, where it came from,
 * how it was built, and what must be printed next to its numbers.
 * Runtime-agnostic: parse JSON here, read files in `datasets-node.ts`.
 * See GLOSSARY.md "Dataset" and "Indicator".
 */
import { z } from "zod";
import { InstantCodec, YearMonthCodec } from "./temporal.ts";

/** `census-2021`: lower case letters, digits and hyphens, stable for ever once published. */
export const DatasetId = z
  .string()
  .regex(/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/)
  .brand<"DatasetId">();
export type DatasetId = z.infer<typeof DatasetId>;

/** `noCar`: an indicator, camelCase like every key in our JSON. */
export const IndicatorKey = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*$/)
  .brand<"IndicatorKey">();
export type IndicatorKey = z.infer<typeof IndicatorKey>;

/** `ethnicity.white`: a topic and a field inside it, both camelCase. The path to one stored count. */
export const FieldPath = z
  .string()
  .regex(/^[a-z][A-Za-z0-9]*\.[a-z][A-Za-z0-9]*$/)
  .brand<"FieldPath">();
export type FieldPath = z.infer<typeof FieldPath>;

/**
 * An ONS geography and its vintage as ONS names it: `OA21`, `WD26`, `LAD26`.
 * Kept generic (a string, not an enum) so any dataset can name any geography.
 */
export const GeographyId = z.string().regex(/^[A-Z]{2,5}\d{2}$/);
export type GeographyId = z.infer<typeof GeographyId>;

/** Any GSS code, of any kind of area: `E05009374`, `K04000001`. */
export const AreaCode = z
  .string()
  .regex(/^[EWSNK]\d{8}$/)
  .brand<"AreaCode">();
export type AreaCode = z.infer<typeof AreaCode>;

/** `2021-03-21` on disk, `Temporal.PlainDate` in memory. */
export const PlainDateCodec = z.codec(z.iso.date(), z.instanceof(Temporal.PlainDate), {
  decode: (text) => Temporal.PlainDate.from(text),
  encode: (date) => date.toString(),
});

const Url = z.url();

export const Indicator = z
  .object({
    key: IndicatorKey,
    label: z.string().min(1),
    /** Counts are all we store. Percentages are derived at run time. */
    unit: z.literal("count"),
    /** The stored fields that make up this indicator, in display order. */
    components: z
      .array(z.object({ field: FieldPath, label: z.string().min(1) }).readonly())
      .min(1)
      .readonly(),
    /** The field the components are divided by, or null when the indicator is a plain count. */
    denominator: FieldPath.nullable(),
    /** Always neutral: a rank is not a quality ranking. */
    higherIs: z.literal("neutral"),
    caveats: z.array(z.string()).readonly(),
  })
  .readonly();
export type Indicator = z.infer<typeof Indicator>;

export const Dataset = z
  .object({
    id: DatasetId,
    title: z.string().min(1),
    publisher: z.string().min(1),
    /** Where the numbers come from: a page and the table ids used there. */
    source: z
      .object({
        url: Url,
        tables: z
          .array(z.object({ table: z.string(), id: z.string(), title: z.string() }).readonly())
          .min(1)
          .readonly(),
      })
      .readonly(),
    /** The geography the numbers were published at. */
    sourceGeography: GeographyId,
    /** The geography of the primary rows (wards). Other levels in `aggregatedTo` are sums of the same source rows. */
    outputGeography: GeographyId,
    aggregatedTo: z.array(z.string()).readonly(),
    /** The date the numbers describe (for Census 2021, census day). */
    vintage: PlainDateCodec,
    /** How the source rows became the output rows, e.g. `oa21-sum-to-wd26`. Say "best-fit" in output when it is. */
    method: z.string().min(1),
    /** The lookup that joined source to output geography, and its own vintage. Null when none was used. */
    lookup: z.object({ id: z.string(), url: Url }).readonly().nullable(),
    lookupVintage: YearMonthCodec.nullable(),
    fetchedAt: InstantCodec,
    licence: z.object({ name: z.string(), url: Url }).readonly(),
    /** Printed with every output. */
    attribution: z.array(z.string().min(1)).min(1).readonly(),
    /** See GLOSSARY.md "Small numbers". Named here so every consumer uses the same rule. */
    smallNumbers: z
      .object({
        /** Flag any ratio whose denominator is below this. */
        denominatorBelow: z.number().int().positive(),
        /** Show percentages to at most this many decimal places. */
        percentDecimals: z.number().int().min(0).max(2),
      })
      .readonly(),
    /** What a reader must know before trusting or comparing the numbers, shown wherever they are. */
    caveats: z.array(z.string().min(1)).readonly(),
    /** The stored file, relative to `data/`. */
    data: z
      .object({
        file: z.string(),
        areas: z.number().int().positive(),
        /** Every field path each area has, in file order. */
        fields: z.array(FieldPath).min(1).readonly(),
        /** Areas with no source rows: absent from the file (no data, never zero). */
        noData: z.array(AreaCode).readonly(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .readonly(),
    indicators: z.array(Indicator).min(1).readonly(),
  })
  .readonly()
  .superRefine((dataset, ctx) => {
    const fields = new Set<string>(dataset.data.fields);
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (fields.size !== dataset.data.fields.length) issue("duplicate field");
    const keys = dataset.indicators.map((indicator) => indicator.key);
    if (new Set(keys).size !== keys.length) issue("duplicate indicator key");
    for (const indicator of dataset.indicators) {
      const used = [...indicator.components.map((c) => c.field), ...(indicator.denominator ? [indicator.denominator] : [])];
      for (const field of used) if (!fields.has(field)) issue(`indicator ${indicator.key} uses unknown field ${field}`);
    }
  });
export type Dataset = z.infer<typeof Dataset>;

/** The shape of `data/datasets.json`. */
export const Registry = z.object({ datasets: z.array(Dataset).readonly() }).readonly();
export type Registry = z.infer<typeof Registry>;

/** Encode a dataset to its JSON form (dates back to text). */
export const encodeDataset = (dataset: Dataset) => Dataset.encode(dataset);

export type DatasetIndex = Readonly<{
  datasets: readonly Dataset[];
  get: (id: string) => Dataset | undefined;
  /** The dataset that owns an indicator key, if any. */
  indicator: (key: string) => Readonly<{ dataset: Dataset; indicator: Indicator }> | undefined;
}>;

/** Parse the registry JSON once; reject duplicate dataset ids and indicator keys across datasets. */
export function parseDatasets(json: unknown): DatasetIndex {
  const { datasets } = Registry.parse(json);
  const byId = new Map<string, Dataset>();
  const byKey = new Map<string, { dataset: Dataset; indicator: Indicator }>();
  for (const dataset of datasets) {
    if (byId.has(dataset.id)) throw new Error(`Duplicate dataset id ${dataset.id}`);
    byId.set(dataset.id, dataset);
    for (const indicator of dataset.indicators) {
      if (byKey.has(indicator.key)) throw new Error(`Indicator ${indicator.key} is in two datasets`);
      byKey.set(indicator.key, { dataset, indicator });
    }
  }
  return { datasets, get: (id) => byId.get(id), indicator: (key) => byKey.get(key) };
}

/** One area's counts: topics of fields of non-negative integers. No nulls: an area with no data is absent. */
export const AreaCounts = z.record(z.string(), z.record(z.string(), z.number().int().nonnegative().readonly()).readonly()).readonly();
export type AreaCounts = z.infer<typeof AreaCounts>;

/** `data/indicators/<id>.json`: the counts of every area that has data, keyed by GSS code. */
export const IndicatorStore = z
  .object({
    dataset: DatasetId,
    areas: z.record(AreaCode, AreaCounts).readonly(),
  })
  .readonly();
export type IndicatorStore = z.infer<typeof IndicatorStore>;

/** The counts of one area, or `undefined` when the dataset has no data for it (say "no Census data", never zero). */
export const areaCounts = (store: IndicatorStore, code: string): AreaCounts | undefined => (store.areas as Readonly<Record<string, AreaCounts | undefined>>)[code];

/** The count at a field path such as `ethnicity.white`, or `undefined` when the area has no data. */
export function fieldValue(store: IndicatorStore, code: string, field: FieldPath): number | undefined {
  const [topic, name] = field.split(".") as [string, string];
  return areaCounts(store, code)?.[topic]?.[name];
}
