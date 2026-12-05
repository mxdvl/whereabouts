import { equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle, preferredFormat } from "./http.ts";
import { openPostcodes } from "./postcodes.ts";
import { loadWards } from "./wards.ts";

const deps = { wards: loadWards(), postcodes: openPostcodes() };
const HTML = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const JSON_ = { accept: "application/json" };
const get = (path: string, headers: Record<string, string> = {}) =>
  handle(new Request(`https://example.test${path}`, { headers }), deps);

test("content negotiation", () => {
  equal(preferredFormat(HTML.accept), "html");
  equal(preferredFormat("application/json"), "json");
  equal(preferredFormat("*/*"), "other");
  equal(preferredFormat(null), "other");
  equal(preferredFormat("text/html;q=0.5, application/json"), "json");
});

test("/: HTML landing uses the request origin; other Accept stays plain text", async () => {
  const page = await get("/", HTML);
  equal(page.status, 200);
  match(page.headers.get("content-type")!, /text\/html/);
  const body = await page.text();
  ok(body.includes("https://example.test/mcp"));
  ok(body.includes('action="/search"') && body.includes('lang="en-GB"'));
  ok(body.includes("/postcodes/E15-2GW") && body.includes("Hackney%20Wick"));
  const text = await get("/");
  match(text.headers.get("content-type")!, /text\/plain/);
  ok((await text.text()).includes("https://example.test/mcp"));
});

test("HTML pages carry security headers and no scripts", async () => {
  const response = await get("/postcodes/E15-2GW", HTML);
  equal(response.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'");
  equal(response.headers.get("x-content-type-options"), "nosniff");
  equal(response.headers.get("referrer-policy"), "no-referrer");
  equal(response.headers.get("cache-control"), "public, max-age=3600");
  ok(!(await response.text()).includes("<script"));
});

test("postcode page: ward link, map, vintages; neighbour links resolve", async () => {
  const body = await (await get("/postcodes/E15-2GW", HTML)).text();
  ok(body.includes('<a href="/wards/E05009374">Hackney Wick</a>'));
  ok(body.includes('<svg role="img"'));
  ok(body.includes("Open Government Licence"));
  const ward = await (await get("/wards/E05009374", HTML)).text();
  const links = [...ward.matchAll(/href="(\/wards\/E\d+)"/g)].map((m) => m[1]!);
  ok(links.length >= 6);
  for (const link of links) equal((await get(link, HTML)).status, 200, link);
});

test("postcode JSON is the tool's structured shape", async () => {
  const response = await get("/postcodes/E15-2GW", JSON_);
  equal(response.status, 200);
  const data: any = await response.json();
  equal(data.status, "found");
  equal(data.postcode, "E15 2GW");
  equal(data.ward.code, "E05009374");
  equal(data.district, "E15");
  ok(data.vintage.wards && data.vintage.postcodes && data.attribution.length > 0);
});

test("non-canonical postcodes redirect with 308", async () => {
  for (const path of ["/postcodes/E152GW", "/postcodes/e15-2gw", "/postcodes/E15%202GW", "/postcodes/e15%202gw"]) {
    const response = await get(path);
    equal(response.status, 308, path);
    equal(response.headers.get("location"), "/postcodes/E15-2GW", path);
  }
});

test("invalid, unknown and Scottish postcodes and unknown wards are 404", async () => {
  equal((await get("/postcodes/banana", HTML)).status, 404);
  const invalid: any = await (await get("/postcodes/banana", JSON_)).json();
  equal(invalid.status, "invalid");
  equal((await get("/postcodes/EH1-1YZ", JSON_)).status, 404);
  equal((await get("/postcodes/E1-9ZZ", HTML)).status, 404);
  equal((await get("/wards/E05999999", HTML)).status, 404);
  equal((await get("/wards/Hackney%20Wick", HTML)).status, 404);
  equal((await get("/nope", HTML)).status, 404);
  equal((await get("/postcodes/E15-2GW/extra", HTML)).status, 404);
});

test("ward JSON is the neighbouring_wards shape", async () => {
  const data: any = await (await get("/wards/e05009374", JSON_)).json();
  equal(data.status, "found");
  equal(data.neighbours.length, 6);
  equal(data.vintage, "2026-12");
});

test("/search redirects to a single result and lists several", async () => {
  const postcode = await get("/search?q=e15%202gw");
  equal(postcode.status, 302);
  equal(postcode.headers.get("location"), "/postcodes/E15-2GW");
  const ward = await get("/search?q=hackney%20wick");
  equal(ward.status, 302);
  equal(ward.headers.get("location"), "/wards/E05009374");
  const many = await get("/search?q=Abbey", HTML);
  equal(many.status, 200);
  ok((await many.text()).includes('href="/wards/E05'));
  const json: any = await (await get("/search?q=Abbey", JSON_)).json();
  equal(json.status, "ambiguous");
  ok(json.candidates.length > 1);
  const none = await get("/search?q=zzzzqqq", HTML);
  ok((await none.text()).includes("No match"));
});

test("user input is escaped everywhere it is echoed", async () => {
  const evil = "<script>alert(1)</script>";
  for (const path of [`/search?q=${encodeURIComponent(evil)}`, `/postcodes/${encodeURIComponent(evil)}`, `/wards/${encodeURIComponent(evil)}`, `/${encodeURIComponent(evil)}`]) {
    const body = await (await get(path, HTML)).text();
    ok(!body.includes(evil), path);
    ok(!body.includes("<script"), path);
  }
  const body = await (await get(`/search?q=${encodeURIComponent(evil)}`, HTML)).text();
  ok(body.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("non-GET methods are rejected", async () => {
  equal((await handle(new Request("https://example.test/", { method: "POST" }), deps)).status, 405);
});
