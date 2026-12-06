import { equal, match, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { EXAMPLES } from "./examples.ts";
import { handle, preferredFormat } from "./http.ts";
import { figure } from "./pages.ts";
import { loadWards, openPostcodes } from "./node.ts";

const deps = { wards: loadWards(), postcodes: openPostcodes() };
const HTML = { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const JSON_ = { accept: "application/json" };
const get = (path: string, headers: Record<string, string> = {}) =>
  handle(new Request(`https://example.test${path}`, { headers }), deps);

test("content negotiation", () => {
  equal(preferredFormat(HTML.accept), "html");
  equal(preferredFormat("application/json"), "other");
  equal(preferredFormat("*/*"), "other");
  equal(preferredFormat("text/*"), "other");
  equal(preferredFormat(null), "other");
  equal(preferredFormat("text/html;q=0.5, application/json"), "other");
  equal(preferredFormat("text/html, application/json"), "html");
  equal(preferredFormat("text/html, application/*"), "html");
  equal(preferredFormat("text/html;q=0, */*"), "other");
  equal(preferredFormat("text/html;q=0.5, application/*;q=0.1"), "html");
  equal(preferredFormat("text/html, application/json;q=999"), "html", "q is clamped to 1, so it ties and HTML wins");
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

test("every example on the root page resolves, in HTML and as JSON", async () => {
  const landing = await (await get("/", HTML)).text();
  const text = await (await get("/")).text();
  for (const { path } of EXAMPLES) {
    ok(landing.includes(`href="${path}"`), `landing lists ${path}`);
    ok(text.includes(`https://example.test${path}`), `plain text lists ${path}`);
    for (const accept of [HTML, JSON_]) {
      let response = await get(path, accept);
      if (response.status === 302) response = await get(response.headers.get("location")!, accept);
      equal(response.status, 200, `${path} (${accept})`);
    }
  }
});

test("HTML pages carry security headers and no scripts", async () => {
  const response = await get("/postcodes/E15-2GW", HTML);
  equal(response.headers.get("content-security-policy"), "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  equal(response.headers.get("x-frame-options"), "DENY");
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
  equal((await get("/wards/Abbey", JSON_)).status, 404, "names are not ward codes");
  equal((await get("/nope", HTML)).status, 404);
  equal((await get("/postcodes/E15-2GW/extra", HTML)).status, 404);
});

test("ward JSON is the neighbouring_wards shape", async () => {
  const response = await get("/wards/E05009374", JSON_);
  equal(response.status, 200);
  const data: any = await response.json();
  equal(data.status, "found");
  equal(data.neighbours.length, 6);
  equal(data.vintage, deps.wards.vintage.toString());
  equal(data.svg, undefined);
});

test("ward codes are canonicalised with a 308 that keeps the query string", async () => {
  const response = await get("/wards/e05009374?x=1");
  equal(response.status, 308);
  equal(response.headers.get("location"), "/wards/E05009374?x=1");
  const postcode = await get("/postcodes/e152gw?x=1");
  equal(postcode.headers.get("location"), "/postcodes/E15-2GW?x=1");
});

test("trailing slashes redirect to the canonical URL; double slashes never redirect off-site", async () => {
  for (const [path, location] of [["/wards/E05009374/", "/wards/E05009374"], ["/postcodes/E15-2GW/?a=b", "/postcodes/E15-2GW?a=b"], ["/search/?q=x", "/search?q=x"]] as const) {
    const response = await get(path);
    equal(response.status, 308, path);
    equal(response.headers.get("location"), location, path);
  }
  for (const path of ["//evil.test/", "//evil.test/x/", "///"]) {
    const response = await get(path, HTML);
    equal(response.headers.get("location")?.startsWith("//") ?? false, false, path);
  }
});

test("one format rule: HTML only for text/html; everything else is JSON, except / which is text", async () => {
  for (const headers of [{}, { accept: "*/*" }, { accept: "text/*" }, { accept: "application/json" }, { accept: "text/html;q=0, */*" }]) {
    const label = JSON.stringify(headers);
    const ok_ = await get("/postcodes/E15-2GW", headers);
    match(ok_.headers.get("content-type")!, /application\/json/, label);
    for (const path of ["/postcodes/banana", "/postcodes/E1-9ZZ", "/wards/E05999999", "/nope", "/search?q=zzzzqqq"]) {
      const response = await get(path, headers);
      equal(response.status, 404, `${path} ${label}`);
      match(response.headers.get("content-type")!, /application\/json/, `${path} ${label}`);
      equal(((await response.json()) as any).status === undefined, false);
    }
    match((await get("/", headers)).headers.get("content-type")!, /text\/plain/, label);
    match((await get("/search?q=Abbey", headers)).headers.get("content-type")!, /application\/json/, label);
  }
  match((await get("/postcodes/E15-2GW", { accept: "text/html;q=0.9, application/json;q=0.1" })).headers.get("content-type")!, /text\/html/);
});

test("every negotiated response says Vary: Accept; CSP and framing protection are on every HTML response", async () => {
  for (const path of ["/", "/postcodes/E15-2GW", "/wards/E05009374", "/search?q=Abbey", "/search?q=zzzzqqq", "/postcodes/banana", "/nope"]) {
    for (const headers of [HTML, JSON_, {}]) {
      const response = await get(path, headers);
      equal(response.headers.get("vary"), "accept", `${path} ${JSON.stringify(headers)}`);
      if (response.headers.get("content-type")?.includes("text/html")) {
        match(response.headers.get("content-security-policy")!, /frame-ancestors 'none'/, path);
        equal(response.headers.get("x-frame-options"), "DENY", path);
      }
    }
  }
  const missing = await get("/nope", HTML);
  equal(missing.status, 404);
  match(missing.headers.get("content-security-policy")!, /default-src 'none'/);
  equal(missing.headers.get("cache-control"), null, "errors are not cached");
});

test("HEAD has the headers of GET and no body", async () => {
  const response = await handle(new Request("https://example.test/postcodes/E15-2GW", { method: "HEAD", headers: HTML }), deps);
  equal(response.status, 200);
  match(response.headers.get("content-type")!, /text\/html/);
  equal(response.headers.get("vary"), "accept");
  equal(await response.text(), "");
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
  for (const headers of [HTML, JSON_]) equal((await get(`/search?q=${"a".repeat(101)}`, headers)).status, 400);
  equal((await get(`/search?q=${"a".repeat(100)}`, HTML)).status, 404);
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

test("quotes in user input cannot break out of attributes, <title> or <meta>", async () => {
  const evil = `"><img src=x onerror=alert(1)>'`;
  for (const path of [`/search?q=${encodeURIComponent(evil)}`, `/postcodes/${encodeURIComponent(evil)}`, `/${encodeURIComponent(evil)}`]) {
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
  for (const path of ["/postcodes/%", "/postcodes/%E0%A4%A", "/postcodes/E15%00", "/wards/%", "/wards/%00", "/wards/E05009374%0d%0aSet-Cookie:x=1", "/%", "/%00"]) {
    for (const headers of [HTML, JSON_]) {
      const response = await get(path, headers);
      equal(response.status, 404, path);
      equal(response.headers.get("set-cookie"), null, path);
    }
  }
  const spaced = await get("/postcodes/E15%0d%0a2GW");
  equal(spaced.status, 308, "line breaks are whitespace; the redirect target is rebuilt from the parsed postcode");
  equal(spaced.headers.get("location"), "/postcodes/E15-2GW");
  const search = await get("/search?q=%00%0d%0a", HTML);
  ok(search.status === 404);
  const bad = await get("/search?q=%", HTML);
  ok(bad.status === 404);
});

test("non-GET methods are rejected", async () => {
  equal((await handle(new Request("https://example.test/", { method: "POST" }), deps)).status, 405);
});
