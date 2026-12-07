import { strict as assert } from "node:assert";
import test from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { renderLadder } from "./ladder/index.ts";
import { ladderOf } from "./ladder/model.ts";
import { placeAt, type Geography } from "./places.ts";

const geo: Geography = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Parameters<typeof placeAt>[1], code: string) => placeAt(geo, level, code)!;

test("Abbey has one nested postal tree and no repeated subject heading", () => {
  const abbey = [...geo.wards.wards].find((ward) => ward.name === "Abbey" && ward.ladName === "Buckinghamshire")!;
  const markup = renderLadder(geo, at("ward", abbey.code)).text;
  assert.equal((markup.match(/Related postcodes/g) ?? []).length, 1);
  assert.match(markup, /HP10 8··/);
  assert.ok(!markup.includes("Postcode districts in Abbey"));
  assert.match(markup, /<details><summary><a href="\/postal\/hp" aria-label="HP">HP<\/a> <span class="muted">—/);
});

test("every branch starts collapsed, in a list without numbers", () => {
  const markup = renderLadder(geo, at("ward", "E05009374")).text;
  assert.ok(!markup.includes("<details open"));
  assert.ok(!markup.includes("<ol>"));
  assert.match(markup, /<details><summary>/);
  assert.match(markup, /<li class="leaf">/);
});

test("postal pages relate back through a nested administrative tree", () => {
  const tree = ladderOf(geo, at("sector", "HP10 8"));
  assert.equal(tree.related?.title, "Related administrative areas");
  assert.equal(tree.related?.tree[0]?.place.level, "nation");
});
