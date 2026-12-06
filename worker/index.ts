// Temporal first: later modules use it at load time. Workers don't ship it yet.
import "temporal-polyfill/global";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import regular from "../fonts/IBMPlexSans-Regular.ttf";
import bold from "../fonts/IBMPlexSans-Bold.ttf";
import wardsText from "../data/wards.topojson";
import nationsText from "../data/outlines/nations.topojson";
import regionsText from "../data/outlines/regions.topojson";
import authoritiesText from "../data/outlines/authorities.topojson";
import manifest from "../data/postcodes/manifest.json" with { type: "json" };
import { FONT_FAMILY } from "../src/fonts.ts";
import { handle, type Deps } from "../src/http.ts";
import { parseOutlines, type Outlines } from "../src/outlines.ts";
import type { PostcodeLookup } from "../src/postcode.ts";
import { postcodesFrom } from "../src/postcodes.ts";
import { createServer, type Rasterise } from "../src/server.ts";
import { parseWards, type WardIndex } from "../src/wards.ts";
import { AREAS } from "./postcode-files.ts";

// Parsed on first request, not at startup (Workers allow ~1 s to start).
let wards: WardIndex | undefined;
let postcodes: PostcodeLookup | undefined;
let outlines: Outlines | undefined;
let wasmReady: Promise<void> | undefined;

/** No system fonts exist on Workers, so the bundled IBM Plex Sans is loaded explicitly. */
const fonts = [regular, bold].map((buffer) => new Uint8Array(buffer));
const rasterise: Rasterise = (svg) =>
  new Resvg(svg, { fitTo: { mode: "width", value: 800 }, font: { loadSystemFonts: false, fontBuffers: fonts, defaultFontFamily: FONT_FAMILY } })
    .render()
    .asPng();

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-expose-headers": "mcp-session-id",
} as const;

function load(): Deps & { outlines: Outlines } {
  wards ??= parseWards(JSON.parse(wardsText));
  postcodes ??= postcodesFrom(manifest, (area) => {
    const bytes = AREAS[area];
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  });
  outlines ??= parseOutlines({ nations: JSON.parse(nationsText), regions: JSON.parse(regionsText), authorities: JSON.parse(authoritiesText) });
  return { wards, postcodes, outlines };
}

async function mcp(request: Request): Promise<Response> {
  wasmReady ??= initWasm(resvgWasm);
  await wasmReady;
  const { wards, postcodes, outlines } = load();

  // Stateless (no sessionIdGenerator): a fresh server per request, JSON responses, no sessions.
  const server = createServer({ wards, postcodes, outlines, rasterise, baseUrl: new URL(request.url).origin });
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
    const font = pathname.match(/^\/fonts\/IBMPlexSans-(Regular|Bold)\.ttf$/)?.[1];
    if (font) {
      return new Response(font === "Bold" ? bold : regular, {
        headers: { "content-type": "font/ttf", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" },
      });
    }
    return handle(request, load());
  },
};
