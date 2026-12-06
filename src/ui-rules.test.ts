import { equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadWards, openPostcodes } from "./node.ts";
import { noun } from "./pages-places.ts";

// The human's UI rules, as tests (see AGENTS.md): no parentheses around numbers, lists of
// places are numbered lists, and a per-item quantity is `Name — 65 postcodes` with the dash
// inside the same light, muted span as the quantity.

const deps = { wards: loadWards(), postcodes: openPostcodes() };
const get = async (path: string) =>
  (await handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), deps)).text();

const PAGES = ["/", "/areas", "/areas/E", "/districts/E9", "/sectors/E9-5", "/wards/E05009374", "/authorities/E09000012", "/nations/E92000001", "/postcodes/E15-2GW"];
const text = (html: string) => html.replaceAll(/<[^>]+>/g, "").replaceAll(/\s+/g, " ").trim();
const all = (html: string, tag: string) => [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]!);
const main = (html: string) => /<main\b[\s\S]*?<\/main>/.exec(html)?.[0] ?? html;

test("singular and plural quantities", () => {
  equal(noun(1, "postcodes"), "postcode");
  equal(noun(65, "postcodes"), "postcodes");
  equal(noun(1, "authorities"), "authority");
  equal(noun(2, "authorities"), "authorities");
});

test("no heading or list item has a parenthesised number", async () => {
  for (const path of PAGES) {
    const html = main(await get(path));
    for (const piece of [...all(html, "h1"), ...all(html, "h2"), ...all(html, "h3"), ...all(html, "li")]) {
      doesNotHaveParenthesisedNumber(text(piece), path);
    }
  }
});

function doesNotHaveParenthesisedNumber(value: string, path: string) {
  ok(!/\(\s*\d[\d,.]*\s*[^)]*\)/.test(value), `${path}: "${value}" has a parenthesised number`);
}

// The landing page's "Try it" examples are a few suggestions, not a list anyone counts, so they stay bulleted.
test("lists of places are numbered lists, never bullets", async () => {
  for (const path of PAGES.filter((p) => p !== "/")) {
    const html = main(await get(path));
    for (const list of all(html, "ul")) {
      ok(!/<a href="\/(wards|areas|districts|sectors|authorities|regions|nations|postcodes)\//.test(list), `${path}: a bulleted list of places`);
    }
  }
});

test("a per-item quantity reads `Name — 65 postcodes`, dash and quantity in one muted span", async () => {
  let seen = 0;
  for (const path of ["/areas/E", "/districts/E9", "/sectors/E9-5", "/authorities/E09000012"]) {
    const html = main(await get(path));
    for (const item of all(html, "li")) {
      const plain = text(item);
      if (!/\d[\d,]* (postcode|ward|sector|district|area|authorit)/.test(plain)) continue;
      seen++;
      match(plain, /^.+ — [\d,]+ \S+/, `${path}: "${plain}"`);
      ok(/<span class="muted">— [\d,]+ [^<]+<\/span>/.test(item), `${path}: the dash is not inside the muted span: ${item}`);
    }
  }
  ok(seen >= 8, `expected to see quantities, saw ${seen}`);
});
