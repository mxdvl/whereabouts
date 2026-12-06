import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { openDepth, renderLadder } from "./ladder/index.ts";
import { ladderOf, type Node } from "./ladder/model.ts";
import { placeAt, type Geography } from "./places.ts";

const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;
const leaf = (name: string): Node => ({ place: { level: "postcode", code: name, name, path: `/postcodes/${name}` }, text: name, children: [] });

test("Abbey has one nested postal tree and no repeated subject heading", () => {
  const abbey = [...geo.wards.wards].find((ward) => ward.name === "Abbey" && ward.ladName === "Buckinghamshire")!;
  const markup = renderLadder(geo, at("ward", abbey.code)).text;
  assert.equal((markup.match(/Related postcodes/g) ?? []).length, 1);
  assert.match(markup, /HP10 8··/);
  assert.ok(!markup.includes("Postcode districts in Abbey"));
  assert.match(markup, /<details open><summary><a href="\/postal\/hp" aria-label="HP">HP<\/a> <span class="muted">—/);
});

test("tree open rule opens the first level, then only a small or single-child depth", () => {
  assert.equal(openDepth([leaf("A"), leaf("B")]), 1);
  const chain: Node = { ...leaf("A"), children: [{ ...leaf("B"), children: [leaf("C")] }] };
  assert.equal(openDepth([chain]), 3);
  const wide = Array.from({ length: 26 }, (_, i) => leaf(String(i)));
  assert.equal(openDepth(wide), 1);
});

test("postal pages relate back through a nested administrative tree", () => {
  const tree = ladderOf(geo, at("sector", "HP10 8"));
  assert.equal(tree.related?.title, "Related administrative areas");
  assert.equal(tree.related?.tree[0]?.place.level, "nation");
});
