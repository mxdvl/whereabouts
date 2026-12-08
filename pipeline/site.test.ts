import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import "temporal-polyfill/global";
import { loadOutlines, loadPostal, loadWards, openPostcodes } from "../src/node.ts";
import { hilbert } from "./sprites.ts";
import { renderSite } from "./site.ts";

const postal = loadPostal();
const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...(postal === undefined ? {} : { postal }) };

test("a page draws its map from shared sprites: a <use> per place, no path of its own, no script", () => {
  const files = new Map<string, string>();
  const wanted = ["/administrative/E92000001", "/administrative/E12000007", "/administrative/E05009374", "/postal/e15-2"];
  renderSite(geo, (file, text) => files.set(file, text), { wanted: (path) => wanted.includes(path) });
  for (const path of wanted) {
    const page = files.get(`${path}/index.html`)!;
    ok(page.includes("<svg ") && page.includes('<use href="/maps/'), path);
    ok(!page.includes("<script") && !page.includes("<img"), path);
    ok(!/<path d="M[\d.]+ [\d.]+L/.test(page), `${path}: geometry belongs in the sprites`);
    // Every sprite a page uses exists, with the id it asks for.
    for (const [, file, id] of page.matchAll(/<use href="\/([^"#]+)#([^"]+)"/g)) ok(files.get(file!)?.includes(`<path id="${id}" `), `${path}: ${file}#${id}`);
  }
  // A nation map does not fetch ward detail.
  const nation = files.get("administrative/E92000001/index.html") ?? files.get("/administrative/E92000001/index.html")!;
  ok(!nation.includes("/maps/wards-") && !nation.includes("/maps/authorities-"));
  const headers = files.get("_headers")!;
  ok(headers.startsWith("/*\n") && headers.includes("img-src 'self' data:") && headers.includes("frame-ancestors 'none'"), "the assets carry the page's security headers");
  const sprites = [...files.keys()].filter((f) => f.startsWith("maps/"));
  ok(sprites.length > 20 && sprites.length < 400, `${sprites.length} sprite files`);
  for (const f of sprites) ok(!/fill:|stroke:|style=/.test(files.get(f)!), `${f} carries no style of its own`);
});

test("the Hilbert order keeps neighbours together", () => {
  ok(Math.abs(hilbert(10, 10, 4) - hilbert(10, 11, 4)) < 8);
  equal(hilbert(0, 0, 4), 0);
});
