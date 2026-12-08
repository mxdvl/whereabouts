/**
 * The Worker's request handling, without the bundled files: `worker/index.ts` imports the fonts, the ward index and the
 * postcode areas (wrangler turns those into modules) and hands them to `createApp`. Tests hand it files read from disk.
 *
 * The Worker has 10 ms of CPU a request (free plan): it renders no page and no map and holds no geometry. Pages and
 * maps are static assets (dist/site, pipeline/site.ts) served before the Worker runs. What reaches it: JSON (`.json`),
 * postcode pages, search, the landing page, fonts and /mcp, all from names, neighbours and the postcode files.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { baseUrl } from "../src/base-url.ts";
import { handle, type Deps } from "../src/http.ts";
import type { PostcodeLookup } from "../src/postcode.ts";
import { postcodesFrom, type ReadArea } from "../src/postcodes.ts";
import { createServer } from "../src/server.ts";
import { parseWardIndex, type WardIndex } from "../src/wards.ts";

export type AppFiles = Readonly<{
  regular: ArrayBuffer;
  bold: ArrayBuffer;
  /** The ward index text (`wardIndexText`). */
  wardsIndex: string;
  /** `data/postcodes/manifest.json`, already parsed. */
  manifest: unknown;
  read: ReadArea;
}>;

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, accept, mcp-session-id, mcp-protocol-version",
  "access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
  "access-control-expose-headers": "mcp-session-id",
} as const;

export function createApp(files: AppFiles): Readonly<{ fetch: (request: Request) => Promise<Response> }> {
  // Parsed on first request, not at startup (Workers allow ~1 s to start).
  let wards: WardIndex | undefined;
  let postcodes: PostcodeLookup | undefined;

  const load = (): Deps => {
    wards ??= parseWardIndex(files.wardsIndex);
    postcodes ??= postcodesFrom(files.manifest, files.read);
    return { wards, postcodes };
  };

  async function mcp(request: Request): Promise<Response> {
    const { wards, postcodes } = load();
    // Stateless (no sessionIdGenerator): a fresh server per request, JSON responses, no sessions.
    const server = createServer({ wards, postcodes, baseUrl: baseUrl({ origin: new URL(request.url).origin }) });
    const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
    await server.connect(transport);
    return transport.handleRequest(request);
  }

  return {
    async fetch(request) {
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
        return new Response(font === "Bold" ? files.bold : files.regular, {
          headers: { "content-type": "font/ttf", "cache-control": "public, max-age=31536000, immutable", "access-control-allow-origin": "*" },
        });
      }
      return handle(request, load());
    },
  };
}
