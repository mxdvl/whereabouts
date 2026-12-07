import { YearMonthCodec } from "./temporal.ts";

/**
 * A geography vintage: the month a set of codes and boundaries is valid for.
 * `"2026-12"` on disk, `Temporal.PlainYearMonth` in memory. See GLOSSARY.md "Vintage".
 */
export const GeographyVintage = YearMonthCodec;
export type GeographyVintage = Temporal.PlainYearMonth;

const vintage = (text: string): GeographyVintage => GeographyVintage.decode(text);

/**
 * The ward vintages we know code lists for. ONS publishes Names and Codes layers
 * for most; 2023-05, 2025-12 and 2026-12 only as boundary layers (same codes).
 */
export const WARD_VINTAGES: readonly GeographyVintage[] = [
  vintage("2022-12"),
  vintage("2023-05"),
  vintage("2023-12"),
  vintage("2024-05"),
  vintage("2024-12"),
  vintage("2025-05"),
  vintage("2025-12"),
  vintage("2026-05"),
  vintage("2026-12"),
];

/** The latest ward vintage: what `data/england-wales.topo.json` holds. */
export const LATEST_WARD_VINTAGE: GeographyVintage = vintage("2026-12");

/** Nomis's Census 2021 tables use the December 2022 wards. */
export const NOMIS_WARD_VINTAGE: GeographyVintage = vintage("2022-12");

/** MapIt generation 60, "May 2026 Boundary-Line". Not proven equal to the ONS Dec 2026 wards. */
export const MAPIT_VINTAGE: GeographyVintage = vintage("2026-05");

export const formatVintage = (value: GeographyVintage): string => GeographyVintage.encode(value);

export const sameVintage = (a: GeographyVintage, b: GeographyVintage): boolean =>
  Temporal.PlainYearMonth.compare(a, b) === 0;
