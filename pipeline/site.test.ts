import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import "temporal-polyfill/global";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "../src/node.ts";
import { renderSite } from "./site.ts";

const postal = loadPostal();
const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...(postal === undefined ? {} : { postal }) };

test("a page references its own map.svg and the SVG stands alone", () => {
  const files = new Map<string, string>();
  renderSite(geo, (file, text) => files.set(file, text), (path) => ["/administrative/E92000001", "/administrative/E05009374", "/postal/e15"].includes(path));
  for (const path of ["/administrative/E92000001", "/administrative/E05009374", "/postal/e15"]) {
    const page = files.get(`${path}/index.html`);
    ok(page?.includes(`<img class="map" src="${path}/map.svg"`), path);
    ok(!page?.includes("<svg"), "the map is not inlined");
    const svg = files.get(`${path}/map.svg`);
    ok(svg?.startsWith("<svg ") && svg.includes("prefers-color-scheme"), path);
  }
  equal(files.size, 6);
});
