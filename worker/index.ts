// Temporal first: later modules use it at load time. Workers don't ship it yet.
import "temporal-polyfill/global";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import wardsText from "../data/wards.topojson";
import manifest from "../data/postcodes/manifest.json" with { type: "json" };
import { postcodesFrom, type PostcodeLookup } from "../src/postcodes.ts";
import { createServer, type Rasterise } from "../src/server.ts";
import { parseWards, type WardIndex } from "../src/wards.ts";
import { AREAS } from "./postcode-files.ts";

// Parsed on first request, not at startup (Workers allow ~1 s to start).
let wards: WardIndex | undefined;
let postcodes: PostcodeLookup | undefined;
let wasmReady: Promise<void> | undefined;

/** No system fonts exist on Workers, so PNG maps have no text until a font is bundled (design-consistency issue). */
const rasterise: Rasterise = (svg) =>
  new Resvg(svg, { fitTo: { mode: "width", value: 800 }, font: { loadSystemFonts: false, fontBuffers: [] } })
    .render()
    .asPng();

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-expose-headers": "mcp-session-id",
} as const;

const LANDING = `@mxdvl/whereabouts: UK geography for MCP clients (England and Wales).

MCP endpoint (streamable HTTP): /mcp
Tools: find_postcode, find_ward, neighbouring_wards
Source and licence: https://github.com/mxdvl/whereabouts

Source: Office for National Statistics licensed under the Open Government Licence v.3.0
Contains OS data © Crown copyright and database right 2026
Contains Royal Mail data © Royal Mail copyright and database right 2026
`;

async function mcp(request: Request): Promise<Response> {
  wasmReady ??= initWasm(resvgWasm);
  await wasmReady;
  wards ??= parseWards(JSON.parse(wardsText));
  postcodes ??= postcodesFrom(manifest, (area) => {
    const bytes = AREAS[area];
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  });

  // Stateless (no sessionIdGenerator): a fresh server per request, JSON responses, no sessions.
  const server = createServer({ wards, postcodes, rasterise });
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (pathname === "/mcp") {
      const response = await mcp(request);
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    }
    if (pathname === "/") return new Response(LANDING, { headers: { "content-type": "text/plain; charset=utf-8" } });
    return new Response("Not found", { status: 404 });
  },
};
