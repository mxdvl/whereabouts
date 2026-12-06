/**
 * The Census 2021 tables we store, as Nomis publishes them, and the stored
 * column each cell becomes. Verified against the Nomis dataset overviews
 * (https://www.nomisweb.co.uk/api/v01/dataset/NM_2055_1.overview.json, ...).
 * Counts only: percentages are derived at run time.
 */
import type { ColumnKey, IndicatorKey } from "../src/datasets.ts";

export type CensusTable = Readonly<{
  /** ONS table name, e.g. `TS037`. */
  table: string;
  /** Nomis dataset id. */
  id: string;
  title: string;
  /** The Nomis dimension column, e.g. `C2021_HEALTH_6`. */
  dimension: string;
  /** Categories fetched, in order: Nomis code and the column that stores it. */
  cells: readonly Readonly<{ code: string; column: string }>[];
}>;

export const CENSUS_TABLES = [
  {
    table: "TS001",
    id: "NM_2021_1",
    title: "Number of usual residents in households and communal establishments",
    dimension: "C2021_RESTYPE_3",
    cells: [{ code: "0", column: "residents" }],
  },
  {
    table: "TS037",
    id: "NM_2055_1",
    title: "General health",
    dimension: "C2021_HEALTH_6",
    cells: [
      { code: "0", column: "healthTotal" },
      { code: "1", column: "healthVeryGood" },
      { code: "2", column: "healthGood" },
    ],
  },
  {
    table: "TS021",
    id: "NM_2041_1",
    title: "Ethnic group (broad groups)",
    dimension: "C2021_ETH_20",
    cells: [
      { code: "0", column: "ethnicityTotal" },
      { code: "1001", column: "ethnicityAsian" },
      { code: "1002", column: "ethnicityBlack" },
      { code: "1003", column: "ethnicityMixed" },
      { code: "1004", column: "ethnicityWhite" },
      { code: "1005", column: "ethnicityOther" },
    ],
  },
  {
    table: "TS054",
    id: "NM_2072_1",
    title: "Tenure",
    dimension: "C2021_TENURE_9",
    cells: [
      { code: "0", column: "tenureTotal" },
      { code: "1001", column: "tenureOwned" },
      { code: "1003", column: "tenureSocialRented" },
      { code: "1004", column: "tenurePrivateRented" },
    ],
  },
  {
    table: "TS045",
    id: "NM_2063_1",
    title: "Car or van availability",
    dimension: "C2021_CARS_5",
    cells: [
      { code: "0", column: "carsTotal" },
      { code: "1", column: "carsNone" },
    ],
  },
] as const satisfies readonly CensusTable[];

/** Every stored column, in file order. */
export const CENSUS_COLUMNS = CENSUS_TABLES.flatMap((t) => t.cells.map((c) => c.column));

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

const column = (name: string) => name as ColumnKey;
const key = (name: string) => name as IndicatorKey;

/** The indicators the registry offers, as plain JSON for the registry parser. */
export const CENSUS_INDICATORS = [
  {
    key: key("population"),
    label: "Usual residents",
    unit: "count",
    components: [{ column: column("residents"), label: "Usual residents" }],
    denominator: null,
    higherIs: "neutral",
    caveats: ["Usual residents on census day, 21 March 2021 (TS001)."],
  },
  {
    key: key("health"),
    label: "Good or very good general health",
    unit: "count",
    components: [
      { column: column("healthVeryGood"), label: "Very good health" },
      { column: column("healthGood"), label: "Good health" },
    ],
    denominator: column("healthTotal"),
    higherIs: "neutral",
    caveats: ["Self-assessed health of usual residents (TS037)."],
  },
  {
    key: key("ethnicity"),
    label: "Ethnic group (broad groups)",
    unit: "count",
    components: [
      { column: column("ethnicityAsian"), label: "Asian, Asian British or Asian Welsh" },
      { column: column("ethnicityBlack"), label: "Black, Black British, Black Welsh, Caribbean or African" },
      { column: column("ethnicityMixed"), label: "Mixed or Multiple ethnic groups" },
      { column: column("ethnicityWhite"), label: "White" },
      { column: column("ethnicityOther"), label: "Other ethnic group" },
    ],
    denominator: column("ethnicityTotal"),
    higherIs: "neutral",
    caveats: ["The five broad groups of TS021 only; the detailed groups are not stored."],
  },
  {
    key: key("tenure"),
    label: "Housing tenure",
    unit: "count",
    components: [
      { column: column("tenureOwned"), label: "Owned" },
      { column: column("tenureSocialRented"), label: "Social rented" },
      { column: column("tenurePrivateRented"), label: "Private rented" },
    ],
    denominator: column("tenureTotal"),
    higherIs: "neutral",
    caveats: ["Households (TS054). Shared ownership and rent free are in the total only."],
  },
  {
    key: key("noCar"),
    label: "Households with no car or van",
    unit: "count",
    components: [{ column: column("carsNone"), label: "No car or van" }],
    denominator: column("carsTotal"),
    higherIs: "neutral",
    caveats: ["Households (TS045), not people."],
  },
] as const;
