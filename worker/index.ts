// Temporal first: later modules use it at load time. Workers don't ship it yet.
import "temporal-polyfill/global";

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import regular from "../fonts/IBMPlexSans-Regular.ttf";
import bold from "../fonts/IBMPlexSans-Bold.ttf";
// The ward index without a single shape (worker/generate.ts writes it): names, parents, neighbours, search.
import wardsIndex from "./wards-index.txt";
import manifest from "../data/postcodes/manifest.json" with { type: "json" };
import { DISCOVERY, handle, type Deps } from "../src/http.ts";
import type { PostcodeLookup } from "../src/postcode.ts";
import { postcodesFrom } from "../src/postcodes.ts";
import { createServer } from "../src/server.ts";
import { parseWardIndex, type WardIndex } from "../src/wards.ts";
import { AREAS } from "./postcode-files.ts";

// The Worker has 10 ms of CPU a request (free plan): it renders no page and no map and holds no geometry. Pages and
// maps are static assets (dist/site, pipeline/site.ts) served before the Worker runs. What reaches it: JSON (`.json`),
// postcode pages, search, the landing page, fonts and /mcp, all from names, neighbours and the postcode files.

// Parsed on first request, not at startup (Workers allow ~1 s to start).
let wards: WardIndex | undefined;
let postcodes: PostcodeLookup | undefined;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-expose-headers": "mcp-session-id",
} as const;

function load(): Deps {
  wards ??= parseWardIndex(wardsIndex);
  postcodes ??= postcodesFrom(manifest, (area) => {
    const bytes = AREAS[area];
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  });
  return { wards, postcodes };
}

async function mcp(request: Request): Promise<Response> {
  const { wards, postcodes } = load();
  // Stateless (no sessionIdGenerator): a fresh server per request, JSON responses, no sessions.
  const server = createServer({ wards, postcodes, baseUrl: new URL(request.url).origin });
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
      headers.set("link", DISCOVERY.link);
      for (const [key, value] of Object.entries(CORS)) headers.set(key, value);
      return new Response(response.body, { status: response.status, headers });
    }
    const font = pathname.match(/^\/fonts\/IBMPlexSans-(Regular|Bold)\.ttf$/)?.[1];
    if (font) {
      return new Response(font === "Bold" ? bold : regular, {
        headers: { "content-type": "font/ttf", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*", ...DISCOVERY },
      });
    }
    return handle(request, load());
  },
};
