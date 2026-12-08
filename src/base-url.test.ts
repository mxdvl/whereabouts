import { equal, throws } from "node:assert/strict";
import { test } from "node:test";
import { baseUrl, PRODUCTION_URL } from "./base-url.ts";
import { readFileSync } from "node:fs";

test("the base URL: the request's origin first, then the environment, then production", () => {
  equal(baseUrl(), PRODUCTION_URL);
  equal(baseUrl({ env: {} }), PRODUCTION_URL);
  equal(baseUrl({ env: { WHEREABOUTS_BASE_URL: "http://127.0.0.1:8799/" } }), "http://127.0.0.1:8799");
  equal(baseUrl({ origin: "https://x.dev.whereabouts.mxdvl.com", env: { WHEREABOUTS_BASE_URL: "http://127.0.0.1:8799" } }), "https://x.dev.whereabouts.mxdvl.com");
  throws(() => baseUrl({ env: { WHEREABOUTS_BASE_URL: "not a url" } }), /not a URL/);
});

test("mise run dev and start point links at the local server", () => {
  const mise = readFileSync(new URL("../mise.toml", import.meta.url), "utf8");
  for (const task of ["dev", "start"]) {
    const block = mise.split(`[tasks.${task}]`)[1]!.split("\n[")[0]!;
    equal(/WHEREABOUTS_BASE_URL=http:\/\/127\.0\.0\.1:\$\{PORT:-8799\}/.test(block), true, `${task} sets WHEREABOUTS_BASE_URL`);
  }
});
