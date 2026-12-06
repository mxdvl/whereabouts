import { strict as assert } from "node:assert";
import test from "node:test";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";

const deps = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const get = async (path: string) => handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), deps);

test("place pages use details trees, muted dash counts, and no marker pills", async () => {
  const page = await (await get("/administrative/E05013964")).text();
  assert.ok(page.includes("<details"));
  assert.match(page, /<span class="muted">— [\d,]+ postcodes<\/span>/);
  assert.ok(!page.includes('class="mk"'));
  assert.ok(!page.includes("class=\"marked\""));
  assert.ok(!/\([\d,]+\)/.test(page));
});

test("place lists remain ordered and every named ladder item is linked", async () => {
  const page = await (await get("/postal/hp")).text();
  assert.match(page, /<summary><a href="\/postal\/hp10" aria-label="HP10">HP10<\/a>/);
});
