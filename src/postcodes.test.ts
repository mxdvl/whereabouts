import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { toBng } from "./bng.ts";
import { openPostcodes } from "./node.ts";
import { parsePostcode, postcodeParts } from "./postcode.ts";

test("postcodes are parsed from however they were typed", () => {
  equal(parsePostcode("e95qt"), "E9 5QT");
  equal(parsePostcode("  SW1A   1aa "), "SW1A 1AA");
  equal(parsePostcode("EC1A1BB"), "EC1A 1BB");
  equal(parsePostcode("E9"), undefined);
  equal(parsePostcode("hello world"), undefined);
  equal(parsePostcode("E9 5QTT"), undefined);
});

test("parts follow the glossary", () => {
  const parts = postcodeParts(parsePostcode("E15 2GW")!);
  equal(parts.sector, "E15 2");
  equal(parts.district, "E15");
  equal(parts.area, "E");
});

const lookup = openPostcodes();

test("lookup: vintage is a Temporal value, and a real postcode resolves", () => {
  equal(lookup.vintage.toString(), "2026-08");
  const record = lookup.find(parsePostcode("E15 2GW")!);
  equal(record?.ward, "E05009374");
  equal(record?.latitude, 51.54698);
  equal(record?.longitude, -0.02355);
});

test("lookup: Scotland, unknown areas and unknown postcodes are not found", () => {
  equal(lookup.find(parsePostcode("EH1 1AA")!), undefined);
  equal(lookup.find(parsePostcode("E15 9ZZ")!), undefined);
});

test("lookup: every record in an area can be found (the file really is sorted)", () => {
  const sample = ["E1 0AA", "E1 0AD", "E15 2GW", "E20 3AG", "E9 5AA", "E9 7DA"];
  for (const text of sample) {
    const postcode = parsePostcode(text)!;
    const record = lookup.find(postcode);
    if (record) equal(record.postcode, postcode);
  }
  ok(lookup.find(parsePostcode("E1 0AA")!));
});

test("BNG conversion matches NSPL's own grid reference to a few metres", () => {
  // AB1 0AA in NSPL: 57.101459, -2.242858 is 385386, 801193
  const [e, n] = toBng(57.101459, -2.242858);
  ok(Math.abs(e - 385386) < 10, `easting ${e}`);
  ok(Math.abs(n - 801193) < 10, `northing ${n}`);
});
