/**
 * Web-standard request handler for the human-facing pages and JSON data
 * routes. No node:* imports, so it runs on Workers and in Node tests.
 * `/mcp` is handled elsewhere.
 */
import { toString, type Html } from "./html.ts";
import { landingPage, notFoundPage, postcodePage, searchPage, wardPage, type Provenance } from "./pages.ts";
import { parsePostcode, type PostcodeLookup } from "./postcodes.ts";
import { findWard, lookupPostcode, neighbouringWards, postcodeProvenance } from "./queries.ts";
import type { WardIndex } from "./wards.ts";

export type Deps = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup }>;

const SECURITY = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'self'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;
const CACHE = { "cache-control": "public, max-age=3600" } as const;

type Format = "html" | "json" | "other";

/** HTML only when Accept names text/html and ranks it at least as high as application/json. */
export function preferredFormat(accept: string | null): Format {
  const q = new Map<string, number>();
  for (const part of (accept ?? "").split(",")) {
    const [type, ...params] = part.trim().toLowerCase().split(";");
    if (!type) continue;
    const weight = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const value = weight === undefined ? 1 : Number(weight.slice(2));
    q.set(type.trim(), Number.isNaN(value) ? 0 : value);
  }
  const htmlQ = q.get("text/html") ?? 0;
  const jsonQ = q.get("application/json") ?? 0;
  if (htmlQ > 0 && htmlQ >= jsonQ) return "html";
  return jsonQ > 0 ? "json" : "other";
}

const page = (body: Html, status = 200): Response =>
  new Response(toString(body), {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY, ...(status === 200 ? CACHE : {}) },
  });

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { "x-content-type-options": "nosniff", ...(status === 200 ? CACHE : {}) } });

const redirect = (location: string, status: 302 | 308): Response =>
  new Response(null, { status, headers: { location, "x-content-type-options": "nosniff" } });

const plain = (text: string, status = 200): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", ...(status === 200 ? CACHE : {}) } });

const landingText = (origin: string, provenance: Provenance) => `@mxdvl/whereabouts: UK geography for MCP clients (England and Wales).

MCP endpoint (streamable HTTP): ${origin}/mcp
Tools: find_postcode, find_ward, neighbouring_wards
Source and licence: https://github.com/mxdvl/whereabouts

${provenance.attribution.join("\n")}
`;

/** `E15 2GW` -> `E15-2GW`. */
export const canonicalSegment = (postcode: string): string => postcode.replace(" ", "-");

function decode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

export async function handle(request: Request, { wards, postcodes }: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const format = preferredFormat(request.headers.get("accept"));
  const provenance = postcodeProvenance(wards, postcodes);
  const notFound = (message: string, body: unknown = { status: "notFound", ...provenance }): Response =>
    format === "html" ? page(notFoundPage(message, provenance), 404) : format === "json" ? json(body, 404) : plain(message, 404);

  const [, section, param, ...extra] = url.pathname.split("/");
  if (extra.length > 0 && !(extra.length === 1 && extra[0] === "")) return notFound("There is nothing at this address.");

  switch (section) {
    case "":
      if (param !== undefined) break;
      return format === "html" ? page(landingPage(url.origin, provenance)) : plain(landingText(url.origin, provenance));

    case "postcodes": {
      const input = decode(param ?? "");
      const postcode = input === undefined ? undefined : parsePostcode(input.replaceAll("-", " "));
      if (postcode === undefined) {
        return notFound("That is not a valid UK postcode. It looks like E9 5QT or SW1A 1AA.", { status: "invalid", ...provenance });
      }
      const canonical = canonicalSegment(postcode);
      if (param !== canonical) return redirect(`/postcodes/${canonical}${url.search}`, 308);

      const answer = lookupPostcode(wards, postcodes, postcode);
      if (answer.structured.status !== "found") {
        return notFound(`${postcode} is not a live postcode in England or Wales.`, answer.structured);
      }
      return format === "html" ? page(postcodePage(answer, provenance)) : json(answer.structured);
    }

    case "wards": {
      const code = decode(param ?? "")?.toUpperCase() ?? "";
      const result = neighbouringWards(wards, code);
      if (result.structured.status !== "found" || result.structured.ward.code !== code) {
        return notFound("No ward has that code. Only wards in England and Wales are covered.");
      }
      return format === "html" ? page(wardPage(result, provenance)) : json(result.structured);
    }

    case "search": {
      if (param !== undefined) break;
      const query = (url.searchParams.get("q") ?? "").trim();
      if (query === "") return redirect("/", 302);
      const postcode = parsePostcode(query);
      if (postcode !== undefined) return redirect(`/postcodes/${canonicalSegment(postcode)}`, 302);
      const result = findWard(wards, query);
      if (result.status === "found") return redirect(`/wards/${result.ward.code}`, 302);
      if (format === "json") return json(result);
      return page(searchPage(query, result, provenance));
    }
  }
  return notFound("There is nothing at this address.");
}
