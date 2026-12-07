/**
 * The Census 2021 tables we store, as Nomis publishes them, and the stored
 * column each cell becomes. Verified against the Nomis dataset overviews
 * (https://www.nomisweb.co.uk/api/v01/dataset/NM_2055_1.overview.json, ...).
 * Counts only: percentages are derived at run time.
 */
import type { FieldPath, IndicatorKey } from "../src/datasets.ts";

export type CensusTable = Readonly<{
  /** ONS table name, e.g. `TS037`. */
  table: string;
  /** Nomis dataset id. */
  id: string;
  title: string;
  /** The Nomis dimension column, e.g. `C2021_HEALTH_6`. */
  dimension: string;
  /** Categories fetched, in order: Nomis code, the flat column name used in SQL, and the field path stored in the file. */
  cells: readonly Readonly<{ code: string; column: string; field: string }>[];
}>;

export const CENSUS_TABLES = [
  {
    table: "TS001",
    id: "NM_2021_1",
    title: "Number of usual residents in households and communal establishments",
    dimension: "C2021_RESTYPE_3",
    cells: [{ code: "0", column: "residents", field: "population.total" }],
  },
  {
    table: "TS037",
    id: "NM_2055_1",
    title: "General health",
    dimension: "C2021_HEALTH_6",
    cells: [
      { code: "0", column: "healthTotal", field: "health.total" },
      { code: "1", column: "healthVeryGood", field: "health.veryGood" },
      { code: "2", column: "healthGood", field: "health.good" },
    ],
  },
  {
    table: "TS021",
    id: "NM_2041_1",
    title: "Ethnic group (broad groups)",
    dimension: "C2021_ETH_20",
    cells: [
      { code: "0", column: "ethnicityTotal", field: "ethnicity.total" },
      { code: "1001", column: "ethnicityAsian", field: "ethnicity.asian" },
      { code: "1002", column: "ethnicityBlack", field: "ethnicity.black" },
      { code: "1003", column: "ethnicityMixed", field: "ethnicity.mixed" },
      { code: "1004", column: "ethnicityWhite", field: "ethnicity.white" },
      { code: "1005", column: "ethnicityOther", field: "ethnicity.other" },
    ],
  },
  {
    table: "TS054",
    id: "NM_2072_1",
    title: "Tenure",
    dimension: "C2021_TENURE_9",
    cells: [
      { code: "0", column: "tenureTotal", field: "tenure.total" },
      { code: "1001", column: "tenureOwned", field: "tenure.owned" },
      { code: "1003", column: "tenureSocialRented", field: "tenure.socialRented" },
      { code: "1004", column: "tenurePrivateRented", field: "tenure.privateRented" },
    ],
  },
  {
    table: "TS045",
    id: "NM_2063_1",
    title: "Car or van availability",
    dimension: "C2021_CARS_5",
    cells: [
      { code: "0", column: "carsTotal", field: "cars.total" },
      { code: "1", column: "carsNone", field: "cars.none" },
    ],
  },
] as const satisfies readonly CensusTable[];

/** Every stored column (SQL name), in file order. */
export const CENSUS_COLUMNS = CENSUS_TABLES.flatMap((t) => t.cells.map((c) => c.column));

/** Every stored field path, in file order. */
export const CENSUS_FIELDS = CENSUS_TABLES.flatMap((t) => t.cells.map((c) => c.field));

/** SQL column name to field path. */
export const FIELD_OF = new Map<string, string>(CENSUS_TABLES.flatMap((t) => t.cells.map((c) => [c.column, c.field])));

/**
 * Columns that are parts of a total: each must not exceed the total (give or
 * take disclosure-control noise) and `exact` ones are a full breakdown, so
 * they must add up to it (give or take the same noise).
 */
export const CENSUS_PARTS: readonly Readonly<{ total: string; parts: readonly string[]; exact: boolean }>[] = [
  { total: "healthTotal", parts: ["healthVeryGood", "healthGood"], exact: false },
  { total: "ethnicityTotal", parts: ["ethnicityAsian", "ethnicityBlack", "ethnicityMixed", "ethnicityWhite", "ethnicityOther"], exact: true },
  { total: "tenureTotal", parts: ["tenureOwned", "tenureSocialRented", "tenurePrivateRented"], exact: false },
  { total: "carsTotal", parts: ["carsNone"], exact: false },
];

const field = (path: string) => path as FieldPath;
const key = (name: string) => name as IndicatorKey;

/** The indicators the registry offers, as plain JSON for the registry parser. */
export const CENSUS_INDICATORS = [
  {
    key: key("population"),
    label: "Usual residents",
    unit: "count",
    components: [{ field: field("population.total"), label: "Usual residents" }],
    denominator: null,
    higherIs: "neutral",
    caveats: ["Usual residents on census day, 21 March 2021 (TS001)."],
  },
  {
    key: key("health"),
    label: "Good or very good general health",
    unit: "count",
    components: [
      { field: field("health.veryGood"), label: "Very good health" },
      { field: field("health.good"), label: "Good health" },
    ],
    denominator: field("health.total"),
    higherIs: "neutral",
    caveats: ["Self-assessed health of usual residents (TS037)."],
  },
  {
    key: key("ethnicity"),
    label: "Ethnic group (broad groups)",
    unit: "count",
    components: [
      { field: field("ethnicity.asian"), label: "Asian, Asian British or Asian Welsh" },
      { field: field("ethnicity.black"), label: "Black, Black British, Black Welsh, Caribbean or African" },
      { field: field("ethnicity.mixed"), label: "Mixed or Multiple ethnic groups" },
      { field: field("ethnicity.white"), label: "White" },
      { field: field("ethnicity.other"), label: "Other ethnic group" },
    ],
    denominator: field("ethnicity.total"),
    higherIs: "neutral",
    caveats: ["The five broad groups of TS021 only; the detailed groups are not stored."],
  },
  {
    key: key("tenure"),
    label: "Housing tenure",
    unit: "count",
    components: [
      { field: field("tenure.owned"), label: "Owned" },
      { field: field("tenure.socialRented"), label: "Social rented" },
      { field: field("tenure.privateRented"), label: "Private rented" },
    ],
    denominator: field("tenure.total"),
    higherIs: "neutral",
    caveats: ["Households (TS054). Shared ownership and rent free are in the total only."],
  },
  {
    key: key("noCar"),
    label: "Households with no car or van",
    unit: "count",
    components: [{ field: field("cars.none"), label: "No car or van" }],
    denominator: field("cars.total"),
    higherIs: "neutral",
    caveats: ["Households (TS045), not people."],
  },
] as const;
