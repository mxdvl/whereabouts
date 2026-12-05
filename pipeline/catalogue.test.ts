import { deepEqual as assertEquals } from "node:assert/strict";
import { test } from "node:test";
import { latestBoundary, latestNspl, parseBoundaryName, parseNsplName } from "./catalogue.ts";

// Real service names from the ONS catalogue (December 2026).
const SERVICES = [
  "WD_MAY_2023_UK_BGC",
  "WD_DEC_2025_UK_BGC",
  "WD_MAY_2025_UK_BGC_V2",
  "WD_MAY_2026_UK_BGC",
  "WD_MAY_2026_UK_BFE",
  "WD_DEC_2026_UK_BFC",
  "WD_DEC_2026_UK_BFE",
  "LAD_MAY_2025_UK_BGC_V2",
  "LAD_MAY_2025_UK_BUC",
  "LAD_DEC_2026_UK_BFC",
  "LAD_Dec_2021_GB_BFC_2022",
  "OA_2021_EW_BFE_V9_RUC",
  "OA_2021_EW_BGC_V2_RUC",
  "OA_EW_BGC_with_RUCOA11",
  "RGN_DEC_2025_EN_NC",
] as const;

test("parse NSPL service names", () => {
  const service = "National_Statistics_Postcode_Lookup_(August_2026)_for_the_United_Kingdom_(Hosted_Table)";
  assertEquals(parseNsplName(service), { service, year: 2026, month: 8 });
  assertEquals(parseNsplName("ONS_Postcode_Directory_(August_2026)_(Hosted_Table)"), undefined);
});

test("latest NSPL", () => {
  assertEquals(
    latestNspl([
      "National_Statistics_Postcode_Lookup_(February_2026)_for_the_UK_(Hosted_Table)",
      "National_Statistics_Postcode_Lookup_(August_2026)_for_the_United_Kingdom_(Hosted_Table)",
      "National_Statistics_Postcode_Lookup_(May_2026)_for_the_United_Kingdom",
      "NSPL_Latest_Postcode_Centroids",
    ])?.month,
    8,
  );
});

test("boundary names: only BGC and BFC, clipped, recognisable", () => {
  assertEquals(parseBoundaryName("WD_MAY_2025_UK_BGC_V2"), {
    service: "WD_MAY_2025_UK_BGC_V2",
    level: "WD",
    year: 2025,
    month: 5,
    resolution: "BGC",
    version: 2,
    variant: false,
  });
  for (const ignored of [
    "WD_MAY_2026_UK_BFE", // extent of the realm
    "LAD_MAY_2025_UK_BUC", // ultra generalised
    "LAD_Dec_2021_GB_BFC_2022", // trailing re-publication year
    "OA_EW_BGC_with_RUCOA11", // no vintage
    "RGN_DEC_2025_EN_NC", // names and codes, no geometry
  ]) {
    assertEquals(parseBoundaryName(ignored), undefined, ignored);
  }
});

test("latest boundary: newest vintage, BGC over BFC only within a vintage", () => {
  // Dec 2026 is newer than May 2026, even though only BFC exists for it.
  assertEquals(latestBoundary(SERVICES, "WD")?.service, "WD_DEC_2026_UK_BFC");
  assertEquals(latestBoundary(SERVICES, "LAD")?.service, "LAD_DEC_2026_UK_BFC");
  assertEquals(latestBoundary(SERVICES, "OA")?.service, "OA_2021_EW_BGC_V2_RUC");

  // Same vintage: BGC wins.
  assertEquals(
    latestBoundary(["WD_MAY_2026_UK_BFC", "WD_MAY_2026_UK_BGC"], "WD")?.service,
    "WD_MAY_2026_UK_BGC",
  );
});
