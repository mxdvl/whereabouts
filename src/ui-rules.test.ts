import { equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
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

// The marker before a list item is the marker on the map (see GLOSSARY, "Marker"): the code suffix for
// districts and sectors, the position for wards and authorities.
const markerItems = (html: string) => [...html.matchAll(/<li><span class="mk" aria-hidden="true">([^<]*)<\/span> <a href="([^"]*)">([^<]*)<\/a>/g)].map((m) => ({ marker: m[1]!, href: m[2]!, name: m[3]! }));

test("a district's marker is its code without the area, a sector's its last digit", async () => {
  for (const [path, area] of [["/areas/BN", "BN"], ["/areas/EC", "EC"], ["/areas/E", "E"]] as const) {
    const items = markerItems(main(await get(path)));
    ok(items.length >= 20 || area === "E", path);
    for (const { marker, name } of items) { equal(name.slice(area.length), marker, `${path}: ${name}`); ok(name.startsWith(area)); }
  }
  equal(markerItems(main(await get("/areas/EC"))).find((i) => i.name === "EC1A")?.marker, "1A");
  for (const path of ["/districts/BN1", "/districts/EC1A", "/districts/E9"]) {
    const items = markerItems(main(await get(path)));
    ok(items.length > 2, path);
    for (const { marker, name } of items) equal(name.slice(-1), marker, `${path}: ${name}`);
  }
});

test("wards, authorities, regions and nations are marked by their position in the list", async () => {
  const withMaps = { ...deps, outlines: loadOutlines() };
  const get = async (path: string) => (await handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), withMaps)).text();
  for (const path of ["/authorities/E09000012", "/regions/E12000008", "/nations/E92000001", "/sectors/E9-5", "/nations"]) {
    const items = markerItems(main(await get(path)));
    ok(items.length >= 2, path);
    items.forEach(({ marker }, i) => equal(marker, String(i + 1), `${path}: item ${i + 1}`));
  }
});

test("a marked list is still an ordered list and its marker text is not repeated as a count", async () => {
  const html = main(await get("/districts/BN1"));
  ok(/<ol class="marked"><li><span class="mk" aria-hidden="true">1<\/span> <a href="\/sectors\/BN1-1">BN1 1<\/a> <span class="muted">— [\d,]+ postcodes<\/span><\/li>/.test(html));
});
