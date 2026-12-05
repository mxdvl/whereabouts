import { equal as assertEquals, throws } from "node:assert/strict";
import { test } from "node:test";
import { LadCode, WardCode } from "./codes.ts";
import { InstantCodec, YearMonthCodec } from "./temporal.ts";

test("GSS codes are parsed by kind", () => {
  assertEquals(WardCode.parse("E05009317"), "E05009317");
  assertEquals(LadCode.parse("E09000012"), "E09000012");
  assertEquals(LadCode.parse("W06000015"), "W06000015");
  throws(() => WardCode.parse("E09000012"), "a LAD is not a ward");
  throws(() => LadCode.parse("E05009317"), "a ward is not a LAD");
  throws(() => WardCode.parse("S13002843"), "Scotland is out of scope");
});

test("Temporal codecs round-trip", () => {
  const instant = InstantCodec.parse("2026-12-05T10:32:15.910Z");
  assertEquals(instant instanceof Temporal.Instant, true);
  assertEquals(InstantCodec.encode(instant), "2026-12-05T10:32:15.91Z");

  const vintage = YearMonthCodec.parse("2026-12");
  assertEquals(vintage.month, 12);
  assertEquals(YearMonthCodec.encode(vintage), "2026-12");
  throws(() => YearMonthCodec.parse("2026-13"));
});
