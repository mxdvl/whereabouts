import { equal, match, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { EXAMPLES } from "./examples.ts";
import { handle } from "./http.ts";
import { figure } from "./pages.ts";
import { loadWards, openPostcodes } from "./node.ts";

const deps = { wards: loadWards(), postcodes: openPostcodes() };
type Mode = "html" | "json";
const HTML: Mode = "html";
const JSON_: Mode = "json";
const MODES: readonly Mode[] = [HTML, JSON_];
/** HTML at the path, JSON at the path with `.json` before the query: assets cannot negotiate on `Accept`, so there is no negotiation. */
const jsonPath = (path: string) => path.replace(/^([^?]*?)(\?.*)?$/, (_, p: string, q = "") => `${p === "/" ? "/index" : p}.json${q}`);
const get = (path: string, mode: Mode = "html") =>
  handle(new Request(`https://example.test${mode === "json" ? jsonPath(path) : path}`), deps);

test("/: the HTML landing uses the request origin; /index.txt is the plain text", async () => {
  const page = await get("/");
  equal(page.status, 200);
  match(page.headers.get("content-type")!, /text\/html/);
  const body = await page.text();
  ok(body.includes("https://example.test/mcp"));
  ok(body.includes('action="/search"') && body.includes('lang="en-GB"'));
  ok(body.includes("/postcode/e15-2gw") && body.includes("Hackney%20Wick"));
  ok(body.includes(".json"));
  const text = await handle(new Request("https://example.test/index.txt"), deps);
  match(text.headers.get("content-type")!, /text\/plain/);
  ok((await text.text()).includes("https://example.test/mcp"));
});

test("every example on the root page resolves, in HTML and as JSON", async () => {
  const landing = await (await get("/")).text();
  const text = await (await handle(new Request("https://example.test/index.txt"), deps)).text();
  for (const { path } of EXAMPLES) {
    ok(landing.includes(`href="${path}"`), `landing lists ${path}`);
    ok(text.includes(`https://example.test${path}`), `plain text lists ${path}`);
    // The pre-built places are assets and never reach the Worker; here they answer without a map.
    for (const mode of MODES) {
      let response: Response = await get(path, mode);
      if (response.status === 302) response = await handle(new Request(`https://example.test${response.headers.get("location")!}`), deps);
      equal(response.status, 200, `${path} (${mode})`);
    }
  }
});

test("HTML pages carry security headers and no scripts", async () => {
  const response = await get("/postcode/e15-2gw", HTML);
  equal(response.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  equal(response.headers.get("x-frame-options"), "DENY");
  equal(response.headers.get("x-content-type-options"), "nosniff");
  equal(response.headers.get("referrer-policy"), "no-referrer");
  equal(response.headers.get("cache-control"), "public, max-age=3600");
  ok(!(await response.text()).includes("<script"));
});

test("postcode page: ward link, vintages, no map (it has no pre-built one); neighbour links resolve", async () => {
  const body = await (await get("/postcode/e15-2gw", HTML)).text();
  ok(body.includes('<a href="/administrative/E05009374">Hackney Wick</a>'));
  ok(!body.includes("<svg"), "the Worker draws no map");
  ok(body.includes("Open Government Licence"));
  const ward = await (await get("/administrative/E05009374", HTML)).text();
  const links = [...ward.matchAll(/href="(\/administrative\/E05\d+)"/g)].map((m) => m[1]!);
  ok(links.length >= 6);
  for (const link of links) equal((await get(link, HTML)).status, 200, link);
});

test("postcode JSON is the tool's structured shape", async () => {
  const response = await get("/postcode/e15-2gw", JSON_);
  equal(response.status, 200);
  const data: any = await response.json();
  equal(data.status, "found");
  equal(data.postcode, "E15 2GW");
  equal(data.ward.code, "E05009374");
  equal(data.district, "E15");
  ok(data.vintage.wards && data.vintage.postcodes && data.attribution.length > 0);
});

test("one URL per postcode: other spellings and the old flat paths are plain 404s, never redirects", async () => {
  for (const path of ["/postcode/E15-2GW", "/postcode/e152gw", "/postcode/e15%202gw", "/postcodes/E15-2GW", "/wards/E05009374", "/authorities/E09000012", "/sectors/E9-5"]) {
    const response = await get(path);
    equal(response.status, 404, path);
    equal(response.headers.get("location"), null, path);
  }
});

test("invalid, unknown and Scottish postcodes and unknown wards are 404", async () => {
  equal((await get("/postcode/banana", HTML)).status, 404);
  const invalid: any = await (await get("/postcode/banana", JSON_)).json();
  equal(invalid.status, "invalid");
  equal((await get("/postcode/eh1-1yz", JSON_)).status, 404);
  equal((await get("/postcode/e1-9zz", HTML)).status, 404);
  equal((await get("/administrative/E05999999", HTML)).status, 404);
  equal((await get("/administrative/Hackney%20Wick", HTML)).status, 404);
  equal((await get("/administrative/Abbey", JSON_)).status, 404, "names are not ward codes");
  equal((await get("/nope", HTML)).status, 404);
  equal((await get("/postcode/e15-2gw/extra", HTML)).status, 404);
});

test("ward JSON is the neighbouring_wards shape", async () => {
  const response = await get("/administrative/E05009374", JSON_);
  equal(response.status, 200);
  const data: any = await response.json();
  equal(data.status, "found");
  equal(data.neighbours.length, 6);
  equal(data.vintage, deps.wards.vintage.toString());
  equal(data.svg, undefined);
});

test("trailing slashes are not aliases; double slashes never redirect off-site", async () => {
  for (const path of ["/administrative/E05009374/", "/postcode/e15-2gw/?a=b", "/search/?q=x"]) {
    const response = await get(path);
    equal(response.status, 404, path);
    equal(response.headers.get("location"), null, path);
  }
  for (const path of ["//evil.test/", "//evil.test/x/", "///"]) {
    const response = await get(path);
    equal(response.headers.get("location")?.startsWith("//") ?? false, false, path);
  }
});

test("one format rule: HTML at the path, JSON at the path with .json, whatever the Accept header says", async () => {
  for (const accept of ["application/json", "*/*", "text/html", "text/html;q=0, */*"]) {
    const request = (path: string) => handle(new Request(`https://example.test${path}`, { headers: { accept } }), deps);
    match((await request("/postcode/e15-2gw")).headers.get("content-type")!, /text\/html/, accept);
    match((await request("/postcode/e15-2gw.json")).headers.get("content-type")!, /application\/json/, accept);
  }
  for (const path of ["/postcode/banana", "/postcode/e1-9zz", "/administrative/E05999999", "/nope", "/search?q=zzzzqqq"]) {
    const response = await get(path, JSON_);
    equal(response.status, 404, path);
    match(response.headers.get("content-type")!, /application\/json/, path);
    equal(((await response.json()) as any).status === undefined, false);
    match((await get(path)).headers.get("content-type")!, /text\/html/, path);
  }
  match((await get("/search?q=Abbey", JSON_)).headers.get("content-type")!, /application\/json/);
  const data: any = await (await get("/postcode/e15-2gw", JSON_)).json();
  equal(data.json, "https://example.test/postcode/e15-2gw.json");
  equal((await get("/postcode/e15-2gw.json.json")).status, 404);
});

test("no response varies on Accept; CSP and framing protection are on every HTML response", async () => {
  for (const path of ["/", "/postcode/e15-2gw", "/administrative/E05009374", "/search?q=Abbey", "/search?q=zzzzqqq", "/postcode/banana", "/nope"]) {
    for (const mode of [HTML, JSON_]) {
      const response = await get(path, mode);
      equal(response.headers.get("vary"), null, path);
      if (response.headers.get("content-type")?.includes("text/html")) {
        match(response.headers.get("content-security-policy")!, /frame-ancestors 'none'/, path);
        equal(response.headers.get("x-frame-options"), "DENY", path);
      }
    }
  }
  const missing = await get("/nope");
  equal(missing.status, 404);
  match(missing.headers.get("content-security-policy")!, /default-src 'none'/);
  equal(missing.headers.get("cache-control"), null, "errors are not cached");
});

test("HEAD has the headers of GET and no body", async () => {
  const response = await handle(new Request("https://example.test/postcode/e15-2gw", { method: "HEAD" }), deps);
  equal(response.status, 200);
  match(response.headers.get("content-type")!, /text\/html/);
  equal(await response.text(), "");
});

test("/search redirects to a single result and lists several", async () => {
  const postcode = await get("/search?q=e15%202gw");
  equal(postcode.status, 302);
  equal(postcode.headers.get("location"), "/postcode/e15-2gw");
  const ward = await get("/search?q=hackney%20wick");
  equal(ward.status, 302);
  equal(ward.headers.get("location"), "/administrative/E05009374");
  equal((await get("/search?q=hackney%20wick", JSON_)).headers.get("location"), "/administrative/E05009374.json");
  const many = await get("/search?q=Abbey", HTML);
  equal(many.status, 200);
  ok((await many.text()).includes('href="/administrative/E05'));
  const json: any = await (await get("/search?q=Abbey", JSON_)).json();
  equal(json.status, "found");
  ok(json.groups[0].items.length > 1);
  const none = await get("/search?q=zzzzqqq", HTML);
  equal(none.status, 404);
  ok((await none.text()).includes("No match"));
  equal((await get("/search?q=zzzzqqq", JSON_)).status, 404);
});

test("/search: unknown postcodes are 404 not a redirect; empty and over-long queries are handled for every client", async () => {
  equal((await get("/search?q=E1%209ZZ")).status, 404);
  equal((await get("/search?q=EH1%201YZ", HTML)).status, 404);
  const redirect = await get("/search?q=e152gw");
  equal(redirect.status, 302);
  equal(redirect.headers.get("cache-control"), "no-store");
  equal((await get("/search?q=", HTML)).status, 302);
  equal((await get("/search", HTML)).headers.get("location"), "/");
  const empty = await get("/search?q=%20", JSON_);
  equal(empty.status, 400);
  equal(((await empty.json()) as any).status, "invalid");
  for (const mode of [HTML, JSON_]) equal((await get(`/search?q=${"a".repeat(101)}`, mode)).status, 400);
  equal((await get(`/search?q=${"a".repeat(100)}`, HTML)).status, 404);
});

test("user input is escaped everywhere it is echoed", async () => {
  const evil = "<script>alert(1)</script>";
  for (const path of [`/search?q=${encodeURIComponent(evil)}`, `/postal/${encodeURIComponent(evil)}`, `/postcode/${encodeURIComponent(evil)}`, `/administrative/${encodeURIComponent(evil)}`, `/${encodeURIComponent(evil)}`]) {
    const body = await (await get(path, HTML)).text();
    ok(!body.includes(evil), path);
    ok(!body.includes("<script"), path);
  }
  const body = await (await get(`/search?q=${encodeURIComponent(evil)}`, HTML)).text();
  ok(body.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("quotes in user input cannot break out of attributes, <title> or <meta>", async () => {
  const evil = `"><img src=x onerror=alert(1)>'`;
  for (const path of [`/search?q=${encodeURIComponent(evil)}`, `/postal/${encodeURIComponent(evil)}`, `/postcode/${encodeURIComponent(evil)}`, `/${encodeURIComponent(evil)}`]) {
    const body = await (await get(path, HTML)).text();
    ok(!body.includes("<img"), path);
    ok(!body.includes(evil), path);
    ok(!/content="[^"]*"[^>]*onerror/.test(body), path);
  }
  const body = await (await get(`/search?q=${encodeURIComponent(evil)}`, HTML)).text();
  ok(body.includes("&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&#39;"));
  ok(/<title>Search: [^<]*&lt;img/.test(body));
});

test("the map's aria-label is escaped and not read as a replacement pattern", () => {
  const out = figure("<svg viewBox=\"0 0 1 1\"></svg>", `a "$&" $1 {previous} </svg>`).text;
  equal(out, `<svg role="img" aria-label="a &quot;$&amp;&quot; $1 {previous} &lt;/svg&gt;" viewBox="0 0 1 1"></svg>`);
  throws(() => figure("<g/>", "x"));
});

test("bad percent-encoding and control characters are 404s, never errors or header injection", async () => {
  for (const path of ["/postal/%", "/postal/%E0%A4%A", "/postcode/e15%00", "/administrative/%", "/administrative/%00", "/administrative/E05009374%0d%0aSet-Cookie:x=1", "/%", "/%00"]) {
    for (const mode of [HTML, JSON_]) {
      const response = await get(path, mode);
      equal(response.status, 404, path);
      equal(response.headers.get("set-cookie"), null, path);
    }
  }
  equal((await get("/postcode/e15%0d%0a2gw")).status, 404, "line breaks are not part of a code");
  const search = await get("/search?q=%00%0d%0a", HTML);
  ok(search.status === 404);
  const bad = await get("/search?q=%", HTML);
  ok(bad.status === 404);
});

test("non-GET methods are rejected", async () => {
  equal((await handle(new Request("https://example.test/", { method: "POST" }), deps)).status, 405);
});

test("postcode pages live under /postcode/ and say noindex; /postal/ holds no postcode; every response points at /llms.txt", async () => {
  const page = await get("/postcode/e15-2gw", HTML);
  equal(page.headers.get("x-robots-tag"), "noindex");
  equal((await get("/postcode/e15-2gw.json", JSON_)).headers.get("x-robots-tag"), "noindex");
  equal((await get("/postal/e15-2gw", HTML)).status, 404);
  equal((await get("/postal/e15-2", HTML)).headers.get("x-robots-tag"), null);
  equal((await get("/postcode", HTML)).status, 404);
  equal((await get("/postcode/e15-2", HTML)).status, 404);
  for (const path of ["/", "/postcode/e15-2gw", "/nope", "/search?q=x"]) equal((await get(path, HTML)).headers.get("link"), '</llms.txt>; rel="describedby"', path);
});
