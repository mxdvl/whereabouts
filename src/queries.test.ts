import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { openPostcodes } from "./postcodes.ts";
import { findWard, lookupPostcode, neighbouringWards } from "./queries.ts";
import { loadWards } from "./wards.ts";

const wards = loadWards();
const postcodes = openPostcodes();

test("findWard: found, ambiguous, notFound", () => {
  const found = findWard(wards, "Hackney Wick");
  equal(found.status, "found");
  equal(found.status === "found" && found.ward.code, "E05009374");
  const many = findWard(wards, "Abbey");
  equal(many.status, "ambiguous");
  ok(many.status === "ambiguous" && many.totalCandidates > many.candidates.length - 1);
  equal(findWard(wards, "zzzzqqq").status, "notFound");
});

test("neighbouringWards: structured result plus the SVG", () => {
  const { structured, svg } = neighbouringWards(wards, "E05009374");
  equal(structured.status === "found" && structured.neighbours?.length, 6);
  ok(svg?.startsWith("<svg"));
  deepEqual(neighbouringWards(wards, "E05009374"), { structured, svg });
  equal(neighbouringWards(wards, "Abbey").svg, undefined);
});

test("lookupPostcode: found, invalid, notFound", () => {
  const { structured, svg } = lookupPostcode(wards, postcodes, "e152gw");
  equal(structured.status, "found");
  ok(structured.status === "found" && structured.ward?.name === "Hackney Wick");
  ok(svg?.includes("E15 2GW"));
  equal(lookupPostcode(wards, postcodes, "nope").structured.status, "invalid");
  equal(lookupPostcode(wards, postcodes, "EH1 1YZ").structured.status, "notFound");
  equal(lookupPostcode(wards, postcodes, "EH1 1YZ").svg, undefined);
});
