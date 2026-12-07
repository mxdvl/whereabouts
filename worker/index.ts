// Temporal first: later modules use it at load time. Workers don't ship it yet.
import "temporal-polyfill/global";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import regular from "../fonts/IBMPlexSans-Regular.ttf";
import bold from "../fonts/IBMPlexSans-Bold.ttf";
// Packed topologies (src/arcs.ts): the head as text and the arcs as bytes, neither evaluated at startup.
import wardsHead from "../data/england-wales.head.txt";
import wardsArcs from "../data/england-wales.arcs.bin";
import sectorsHead from "../data/postal/sectors.head.txt";
import sectorsArcs from "../data/postal/sectors.arcs.bin";
import districtsHead from "../data/postal/districts.head.txt";
import districtsArcs from "../data/postal/districts.arcs.bin";
import areasHead from "../data/postal/areas.head.txt";
import areasArcs from "../data/postal/areas.arcs.bin";
import manifest from "../data/postcodes/manifest.json" with { type: "json" };
import { FONT_FAMILY } from "../src/fonts.ts";
import { handle, type Deps } from "../src/http.ts";
import { openPacked } from "../src/arcs.ts";
import { decodePostal, type PostalShapes } from "../src/postal-map.ts";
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
let postal: PostalShapes | undefined;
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

function load(): Deps & { outlines: Outlines; postal: PostalShapes } {
  // Each index keeps only what it needs of the topology, so none holds the parsed head.
  const packed = () => openPacked(wardsHead, new Uint8Array(wardsArcs));
  wards ??= parseWards(packed());
  postcodes ??= postcodesFrom(manifest, (area) => {
    const bytes = AREAS[area];
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  });
  outlines ??= parseOutlines(packed());
  postal ??= decodePostal({
    sectors: () => openPacked(sectorsHead, new Uint8Array(sectorsArcs)),
    districts: () => openPacked(districtsHead, new Uint8Array(districtsArcs)),
    areas: () => openPacked(areasHead, new Uint8Array(areasArcs)),
  });
  return { wards, postcodes, outlines, postal };
}

async function mcp(request: Request): Promise<Response> {
  wasmReady ??= initWasm(resvgWasm);
  await wasmReady;
  const { wards, postcodes, outlines, postal } = load();

  // Stateless (no sessionIdGenerator): a fresh server per request, JSON responses, no sessions.
  const server = createServer({ wards, postcodes, outlines, postal, rasterise, baseUrl: new URL(request.url).origin });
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
