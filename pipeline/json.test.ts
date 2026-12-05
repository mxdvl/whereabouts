import { equal as assertEquals } from "node:assert/strict";
import { test } from "node:test";
import { stringify } from "./json.ts";

test("one key per line to the given depth, compact below", () => {
  const value = { source: { year: 2026 }, sectors: { "E9 5": ["E1", "E2"], "E9 6": ["E3"] } };
  assertEquals(
    stringify(value, 2),
    `{
  "source": {"year":2026},
  "sectors": {"E9 5":["E1","E2"],"E9 6":["E3"]}
}`.replace(
      `{"year":2026}`,
      `{\n    "year": 2026\n  }`,
    ).replace(
      `{"E9 5":["E1","E2"],"E9 6":["E3"]}`,
      `{\n    "E9 5": ["E1","E2"],\n    "E9 6": ["E3"]\n  }`,
    ),
  );
});

test("depth 0 is plain JSON, empties stay empty", () => {
  assertEquals(stringify({ a: [1, 2] }, 0), `{"a":[1,2]}`);
  assertEquals(stringify({}, 2), "{}");
});
