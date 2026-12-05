/**
 * Work out which published ONS release is the latest, from service names alone.
 * ONS names are inconsistent (`WD_MAY_2025_UK_BGC_V2`, `OA_2021_EW_BGC_V2_RUC`,
 * `National_Statistics_Postcode_Lookup_(August_2026)_for_the_UK_...`), so each
 * kind has its own strict pattern, and anything that doesn't match is ignored.
 */

export type Release = Readonly<{ service: string; year: number; month: number }>;

const compareDate = (a: Release, b: Release) => b.year - a.year || b.month - a.month;

// ---------------------------------------------------------------- NSPL

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
] as const;

const NSPL = /^National_Statistics_Postcode_Lookup_\((\w+)_(\d{4})\)_for_the_(?:UK|United_Kingdom)(?:_\(Hosted_Table\))?$/;

export function parseNsplName(service: string): Release | undefined {
  const [, name, year] = NSPL.exec(service) ?? [];
  const index = MONTH_NAMES.findIndex((m) => m === name);
  if (index === -1 || year === undefined) return undefined;
  return { service, year: Number(year), month: index + 1 };
}

export function latestNspl(services: readonly string[]): Release | undefined {
  return services
    .map(parseNsplName)
    .filter((release) => release !== undefined)
    .toSorted(compareDate)
    .at(0);
}

// ---------------------------------------------------------- boundaries

export type BoundaryLevel = "WD" | "LAD" | "OA";
export type Resolution = "BGC" | "BFC";

export type BoundaryRelease = Release &
  Readonly<{ level: BoundaryLevel; resolution: Resolution; version: number; variant: boolean }>;

const MONTH_CODES: Readonly<Record<string, number>> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6,
  JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

/** BGC (20 m) is preferred over BFC when both exist for the same vintage. */
const RANK: Readonly<Record<Resolution, number>> = { BGC: 0, BFC: 1 };

const BOUNDARY = /^(WD|LAD|OA)_(?:([A-Z]{3})_)?(\d{4})_(?:UK|GB|EW)_(BGC|BFC)(?:_V(\d+))?(_RUC)?$/i;

export function parseBoundaryName(service: string): BoundaryRelease | undefined {
  const [, level, month, year, resolution, version, variant] = BOUNDARY.exec(service) ?? [];
  if (!level || !year || !resolution) return undefined;
  return {
    service,
    level: level.toUpperCase() as BoundaryLevel,
    year: Number(year),
    month: month ? (MONTH_CODES[month.toUpperCase()] ?? 0) : 0,
    resolution: resolution.toUpperCase() as Resolution,
    version: version ? Number(version) : 0,
    variant: variant !== undefined,
  };
}

/**
 * Latest vintage wins. Within a vintage: BGC before BFC, then the highest
 * version, then the plain layer over one with extra (`_RUC`) attributes.
 */
export function latestBoundary(
  services: readonly string[],
  level: BoundaryLevel,
): BoundaryRelease | undefined {
  return services
    .map(parseBoundaryName)
    .filter((release): release is BoundaryRelease => release?.level === level)
    .toSorted(
      (a, b) =>
        compareDate(a, b) ||
        RANK[a.resolution] - RANK[b.resolution] ||
        b.version - a.version ||
        Number(a.variant) - Number(b.variant),
    )
    .at(0);
}
