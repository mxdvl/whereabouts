import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { loadOutlines, loadWards } from "./node.ts";
import { WELSH_NAMES } from "./welsh-names.ts";

const outlines = loadOutlines();
const wards = loadWards();

test("every code with a Welsh name exists, under the English name the table gives", () => {
  const known = new Set([...outlines.all("nation"), ...outlines.all("region"), ...outlines.all("authority")].map((s) => s.code));
  const english = new Map<string, string>(wards.wards.map((w) => [w.lad, w.ladName]));
  for (const [code, { english: name, cymraeg }] of Object.entries(WELSH_NAMES)) {
    ok(known.has(code), `${code} is in the data`);
    ok(cymraeg.length > 0);
    if (code.startsWith("W06")) equal(english.get(code), name, `${code}: the English name is the data's`);
  }
});

test("every Welsh authority and both nations have a Welsh name; English authorities have none", () => {
  const welsh = outlines.all("authority").filter((s) => s.code.startsWith("W"));
  ok(welsh.length === 22);
  for (const { code } of welsh) ok(code in WELSH_NAMES, code);
  ok("W92000004" in WELSH_NAMES && "E92000001" in WELSH_NAMES);
  for (const { code } of outlines.all("authority").filter((s) => s.code.startsWith("E"))) ok(!(code in WELSH_NAMES), code);
});
