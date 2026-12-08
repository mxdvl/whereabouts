import { equal } from "node:assert/strict";
import { test } from "node:test";
import { murmur3_32 } from "./murmur3.ts";

test("murmur3_32 matches the reference vectors", () => {
  equal(murmur3_32(""), 0);
  equal(murmur3_32("", 1), 0x514e28b7);
  equal(murmur3_32("", 0xffffffff), 0x81f16f39);
  equal(murmur3_32("hello"), 0x248bfa47);
  equal(murmur3_32("hello, world"), 0x149bbb7f);
  equal(murmur3_32("The quick brown fox jumps over the lazy dog"), 0x2e4ff723);
  equal(murmur3_32("aaaa", 0x9747b28c), 0x5a97808a);
  equal(murmur3_32("abc"), 0xb3dd93fa);
});
