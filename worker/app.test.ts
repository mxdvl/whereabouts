/**
 * The Worker as the platform runs it: static assets answer first, and only a path with no asset reaches `fetch`
 * (`assets` in wrangler.jsonc, `not_found_handling: "none"`). `platform` is that routing with a fake ASSETS binding.
 */
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "temporal-polyfill/global";
import { loadWards } from "../src/node.ts";
import { wardIndexText } from "../src/wards.ts";
import { CORS, createApp } from "./app.ts";

const file = (path: string) => new URL(`../${path}`, import.meta.url);
const bytes = (path: string): ArrayBuffer => {
  const buffer = readFileSync(file(path));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
};

const app = createApp({
  regular: bytes("fonts/IBMPlexSans-Regular.ttf"),
  bold: bytes("fonts/IBMPlexSans-Bold.ttf"),
  wardsIndex: wardIndexText(loadWards()),
  manifest: JSON.parse(readFileSync(file("data/postcodes/manifest.json"), "utf8")),
  read: (area) => {
    try {
      return readFileSync(fileURLToPath(file(`data/postcodes/${area}.csv.br`)));
    } catch {
      return undefined;
    }
  },
});

/** A fake ASSETS binding: exact paths only, like `html_handling: "drop-trailing-slash"` with `not_found_handling: "none"`. */
const ASSETS = new Map([
  ["/administrative/E05009374", "<html>pre-built ward page</html>"],
  ["/maps/wards-1.svg", "<svg/>"],
]);
const reachedWorker: string[] = [];
async function platform(request: Request): Promise<Response> {
  const { pathname } = new URL(request.url);
  const asset = request.method === "GET" ? ASSETS.get(pathname) : undefined;
  if (asset !== undefined) return new Response(asset);
  reachedWorker.push(pathname);
  return app.fetch(request);
}
const get = (path: string, init?: RequestInit) => platform(new Request(`https://example.test${path}`, init));

test("a pre-built page is an asset and never reaches the Worker", async () => {
  reachedWorker.length = 0;
  equal(await (await get("/administrative/E05009374")).text(), "<html>pre-built ward page</html>");
  deepEqual(reachedWorker, []);
});

test("a path with no asset reaches the Worker: JSON at <path>.json is answered, not a 404 page from the platform", async () => {
  reachedWorker.length = 0;
  const response = await get("/administrative/E05009374.json");
  equal(response.status, 200);
  const body = (await response.json()) as { status: string; code: string; url: string; json: string };
  equal(body.status, "found");
  equal(body.code, "E05009374");
  equal(body.url, "https://example.test/administrative/E05009374");
  equal(body.json, "https://example.test/administrative/E05009374.json");
  deepEqual(reachedWorker, ["/administrative/E05009374.json"]);
});

test("a missing asset reaches the Worker, which answers 404 in the site's own page and in JSON", async () => {
  const page = await get("/administrative/E05999999");
  equal(page.status, 404);
  match(page.headers.get("content-type")!, /text\/html/);
  const data = await get("/administrative/E05999999.json");
  equal(data.status, 404);
  equal(((await data.json()) as { status: string }).status, "notFound");
  equal((await get("/nowhere")).status, 404);
});

test("postcode pages and search are the Worker's: they answer from the postcode files", async () => {
  const postcode = await get("/postal/e15-2gw.json");
  equal(postcode.status, 200);
  equal(((await postcode.json()) as { status: string }).status, "found");
  const search = await get("/search?q=hackney%20wick");
  equal(search.status, 302);
  match(search.headers.get("location")!, /E05009374/);
});

test("the landing page is the Worker's and says its own origin", async () => {
  const response = await get("/");
  equal(response.status, 200);
  ok((await response.text()).includes("https://example.test/mcp"));
});

test("OPTIONS answers 204 with the CORS headers, for any path", async () => {
  for (const path of ["/mcp", "/administrative/E05009374.json"]) {
    const response = await get(path, { method: "OPTIONS" });
    equal(response.status, 204);
    for (const [key, value] of Object.entries(CORS)) equal(response.headers.get(key), value, key);
    equal(await response.text(), "");
  }
});

test("/mcp: JSON-RPC over POST answers with the CORS headers and the tools", async () => {
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  const initialize = await get("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } } }),
  });
  equal(initialize.status, 200);
  equal(initialize.headers.get("access-control-allow-origin"), "*");
  equal(initialize.headers.get("access-control-expose-headers"), "mcp-session-id");

  const list = await get("/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
  const { result } = (await list.json()) as { result: { tools: { name: string }[] } };
  const names = result.tools.map((tool) => tool.name);
  for (const name of ["find_postcode", "find_place", "find_ward", "neighbouring_wards", "postcode_area"]) ok(names.includes(name), name);

  const call = await get("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "find_postcode", arguments: { postcode: "E15 2GW" } } }),
  });
  equal(call.status, 200);
  ok((await call.text()).includes("https://example.test/"), "the tool answers with page URLs on the request's origin");
});

test("fonts are served by the Worker, immutable and open to any origin", async () => {
  for (const [name, source] of [
    ["Regular", "fonts/IBMPlexSans-Regular.ttf"],
    ["Bold", "fonts/IBMPlexSans-Bold.ttf"],
  ] as const) {
    const response = await get(`/fonts/IBMPlexSans-${name}.ttf`);
    equal(response.status, 200);
    equal(response.headers.get("content-type"), "font/ttf");
    match(response.headers.get("cache-control")!, /immutable/);
    equal(response.headers.get("access-control-allow-origin"), "*");
    equal((await response.arrayBuffer()).byteLength, bytes(source).byteLength);
  }
  equal((await get("/fonts/Other.ttf")).status, 404);
});
