import assert from "node:assert/strict";
import test from "node:test";
import { loadWards } from "./node.ts";
import { WardColumns } from "./ward-columns.ts";
import { parseWardIndex, wardIndexText } from "./wards.ts";

test("the built ward index text matches the schema the Worker asserts when it reads it", () => {
  const text = wardIndexText(loadWards());
  const columns = WardColumns.parse(JSON.parse(text));
  assert.equal(columns.codes.length, loadWards().wards.length);
});

test("the schema rejects a ragged or out-of-range index (so the test would catch a drift)", () => {
  const good = JSON.parse(wardIndexText(loadWards())) as Record<string, unknown[]>;
  assert.throws(() => WardColumns.parse({ ...good, names: good["names"]!.slice(1) }), /names has/);
  assert.throws(() => WardColumns.parse({ ...good, lad: good["lad"]!.map(() => 10 ** 6) }), /out of range/);
});

test("the Worker's cheap parse and the schema agree on the wards", () => {
  const text = wardIndexText(loadWards());
  assert.equal(parseWardIndex(text).wards.length, WardColumns.parse(JSON.parse(text)).codes.length);
});
