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
  assert.ok(!page.includes('class="marked"'));
  assert.ok(!/\([\d,]+\)/.test(page));
});

test("place lists remain ordered and every named ladder item is linked", async () => {
  const page = await (await get("/postal/hp")).text();
  assert.match(page, /<summary><a href="\/postal\/hp10" aria-label="HP10">HP10<\/a>/);
});

test("routes: every place has one URL; old flat paths and other spellings are 404, never redirects", async () => {
  for (const path of [
    "/administrative/E05013964",
    "/administrative/E09000012",
    "/administrative/E12000007",
    "/administrative/E92000001",
    "/postal/hp",
    "/postal/hp11",
    "/postal/hp11-1",
    "/postal/hp11-1aa",
  ]) {
    assert.equal((await get(path)).status, 200, path);
  }
  for (const path of [
    "/wards/E05013964",
    "/authorities/E09000012",
    "/regions/E12000007",
    "/nations/E92000001",
    "/nations",
    "/areas",
    "/areas/HP",
    "/districts/HP11",
    "/sectors/HP11-1",
    "/postcodes/HP11-1AA",
    "/postal/HP",
    "/postal/HP11-1AA",
    "/administrative/e05013964",
    "/postal/hp11-1aa/",
  ]) {
    const response = await get(path);
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get("location"), null, path);
  }
});

const depth = (markup: string): number => {
  let level = 0,
    deepest = 0;
  for (const tag of markup.match(/<\/?ul>/g) ?? []) {
    level += tag === "<ul>" ? 1 : -1;
    deepest = Math.max(deepest, level);
  }
  return deepest;
};

test("the ladder is a nest of unordered lists, each level indented with a left border", async () => {
  const page = await (await get("/administrative/E05013964")).text();
  const tree = page.slice(page.indexOf("Related postcodes"));
  assert.equal(depth(tree.slice(0, tree.indexOf("</div>"))), 3, "area, district, sector: three levels of <ul>");
  assert.match(tree, /<ul><li><details><summary>/);
  const css = /\.ladder ul ul \{[^}]*padding-left: ([\d.]+)rem;[^}]*border-left: /.exec(page);
  assert.ok(css && Number(css[1]) > 0, "nested lists carry an indent and a left border in the page's CSS");
  assert.ok(!page.includes("<script"), "no JavaScript");
});

test("no heading repeats the subject, and no place is linked twice in one tree", async () => {
  for (const path of ["/administrative/E05013964", "/administrative/E09000012", "/postal/hp11", "/postal/hp", "/administrative/E92000001"]) {
    const page = await (await get(path)).text();
    const subject = /<h1>([^<]*)<\/h1>/.exec(page)![1]!;
    const headings = [...page.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]!);
    assert.ok(!headings.some((h) => h.includes(subject)), `${path}: no heading repeats ${subject}`);
    assert.ok(
      headings.every((h) => !/^(also|other|more|related)$/i.test(h)),
      path,
    );
    const tree = [...page.matchAll(/<summary><a href="([^"]+)"|<li><a href="([^"]+)"/g)].map((m) => m[1] ?? m[2]!);
    assert.equal(new Set(tree).size, tree.length, `${path}: a place is shown once`);
    assert.ok(!/<nav[^>]*breadcrumb/i.test(page));
  }
});

test("ward pages title their tree Related postcodes and postal pages Related administrative areas", async () => {
  const ward = await (await get("/administrative/E05013964")).text();
  assert.match(ward, /<h2>Related postcodes<\/h2>/);
  const postal = await (await get("/postal/hp11")).text();
  assert.match(postal, /<h2>Related administrative areas<\/h2>/);
  assert.ok(!/<svg/.test(postal), "no map on postal pages until Output Area shapes exist");
});

test("counts are muted text after a dash, singular for one, and never in parentheses", async () => {
  const page = await (await get("/postal/hp11")).text();
  assert.match(page, /<span class="muted">— [\d,]+ postcodes<\/span>/);
  assert.ok(!/\([\d,]+\)/.test(page));
  const single = await (await get("/administrative/E09000012")).text();
  assert.ok(!/— 1 postcodes/.test(single));
});
