/**
 * Web-standard request handler for the human-facing pages and JSON data
 * routes. No node:* imports, so it runs on Workers and in Node tests.
 * `/mcp` is handled elsewhere.
 */
import { EXAMPLES, jsonExample } from "./examples.ts";
import { WardCode } from "./codes.ts";
import { html, toString, type Html } from "./html.ts";
import { details, type Row, indexPage, placePage, sections } from "./pages-places.ts";
import { nationsMapHtml } from "./place-maps.ts";
import type { Outlines } from "./outlines.ts";
import { areas, linksFor, linksOut, nations, placeAt, PLURAL_OF, toSegment, urlFor, type Geography, type Level, type Place } from "./places.ts";
import { landingPage, notFoundPage, postcodePage, searchPage, wardPage, type Provenance } from "./pages.ts";
import { parsePostcode, type PostcodeLookup } from "./postcode.ts";
import { lookupPostcode, neighbouringWards, postcodeProvenance, type PostcodeResult, type WardResult } from "./queries.ts";
import { levelShown, onlyMatch, searchPlaces } from "./search.ts";
import type { WardIndex } from "./wards.ts";

export type Deps = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup; outlines?: Outlines }>;

const SECURITY = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;
const CACHE = { "cache-control": "public, max-age=3600" } as const;
/** The same URL answers HTML, JSON or text by `Accept`, so every such response must say so to caches. */
const VARY = { vary: "accept" } as const;
const MAX_QUERY = 100;

type Format = "html" | "other";

/**
 * One rule for every route: HTML only when the client names `text/html` (q > 0)
 * and ranks it at least as high as JSON. Otherwise JSON, which is what `*`/`*`,
 * `text/*`, no Accept (curl) and `application/json` all get; only `/` answers
 * those with plain text. `application/*` counts as JSON. `q` is clamped to 0..1.
 * Wildcards other than `application/*` are deliberately ignored.
 */
export function preferredFormat(accept: string | null): Format {
  const q = new Map<string, number>();
  for (const part of (accept ?? "").split(",")) {
    const [type, ...params] = part.trim().toLowerCase().split(";");
    if (!type) continue;
    const weight = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    const value = weight === undefined ? 1 : Number(weight.slice(2));
    q.set(type.trim(), Number.isNaN(value) ? 0 : Math.min(1, Math.max(0, value)));
  }
  const htmlQ = q.get("text/html") ?? 0;
  const jsonQ = q.get("application/json") ?? q.get("application/*") ?? 0;
  return htmlQ > 0 && htmlQ >= jsonQ ? "html" : "other";
}

const page = (body: Html, status = 200): Response =>
  new Response(toString(body), {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY, ...VARY, ...(status === 200 ? CACHE : {}) },
  });

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { "x-content-type-options": "nosniff", ...VARY, ...(status === 200 ? CACHE : {}) } });

/** Redirects do not depend on `Accept`. 302s (search) are not cached; 308s (canonical forms) may be. */
const redirect = (location: string, status: 302 | 308): Response =>
  new Response(null, { status, headers: { location, "x-content-type-options": "nosniff", ...(status === 302 ? { "cache-control": "no-store" } : {}) } });

const plain = (text: string, status = 200): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", ...VARY, ...(status === 200 ? CACHE : {}) } });

const landingText = (origin: string, provenance: Provenance) => `@mxdvl/whereabouts: UK geography for MCP clients (England and Wales).

Try it (open in a browser):
${EXAMPLES.map((e) => `  ${origin}${e.path}  ${e.note}`).join("\n")}

Scripts get JSON from the same URLs:
  ${jsonExample(origin)}

MCP endpoint (streamable HTTP): ${origin}/mcp
Tools: find_postcode, postcode_area, find_place, find_ward, neighbouring_wards
Source and licence: https://github.com/mxdvl/whereabouts

${provenance.attribution.join("\n")}
`;

/** Path segment to level, for the routes that are one generic place page. */
const LEVEL_OF: Readonly<Record<string, Level>> = {
  authorities: "authority",
  regions: "region",
  nations: "nation",
  areas: "area",
  districts: "district",
  sectors: "sector",
};

/** `E15 2GW` -> `E15-2GW`. */
export const canonicalSegment = (postcode: string): string => postcode.replace(" ", "-");

function decode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/** The postcode page's details: every parent, its location (a link to OpenStreetMap) and the external services under "Elsewhere". */
function postcodeDetails(geo: Geography, here: Place, answer: PostcodeResult & { status: "found" }): Html {
  const { location, links, ward, wardCode } = answer;
  const rows = [
    ...(ward === undefined ? [{ label: "Ward", value: html`${wardCode} (no boundary in our data)` }] : []),
    { label: "Location", value: html`<a href="${links.openStreetMap}">${location.latitude}, ${location.longitude}</a>` },
  ];
  // New external services (findthatpostcode, OpenStreetMap, ...) are listed here and appear together in one row.
  const elsewhere = [
    { name: "findthatpostcode", url: links.findThatPostcode },
    { name: "OpenStreetMap", url: links.openStreetMap },
  ];
  return details(geo, here, { rows, elsewhere });
}

/** A ward page's own facts, ahead of its parents: its code and, in Wales, its Welsh name. */
function wardFacts(result: WardResult): readonly Row[] {
  if (result.status !== "found") return [];
  return [{ label: "Code", value: html`${result.ward.code}` }, ...(result.ward.nameCy === undefined ? [] : [{ label: "Welsh name", value: html`${result.ward.nameCy}` }])];
}

/** Strip the body for HEAD, keeping status and headers. */
export async function handle(request: Request, deps: Deps): Promise<Response> {
  const response = await route(request, deps);
  return request.method === "HEAD" ? new Response(null, { status: response.status, headers: response.headers }) : response;
}

async function route(request: Request, { wards, postcodes, outlines }: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const format = preferredFormat(request.headers.get("accept"));
  const provenance = postcodeProvenance(wards, postcodes);
  const geo = { wards, postcodes, ...(outlines === undefined ? {} : { outlines }) };
  /** What every JSON page adds: where it is and every link out. */
  const placed = (target: Place) => {
    const { links, postcodesTotal } = linksFor(geo, target);
    return {
      level: target.level,
      code: target.code,
      name: target.name,
      path: target.path,
      url: urlFor(url.origin, target),
      links: linksOut(url.origin, links),
      ...(postcodesTotal !== undefined && postcodesTotal > (links.contains.postcodes?.length ?? 0) ? { postcodesTotal } : {}),
    };
  };
  const fail = (message: string, body: unknown, status: 400 | 404): Response =>
    format === "html" ? page(notFoundPage(message, provenance, status === 400 ? "Bad request" : "Not found"), status) : json({ ...(body as object), message }, status);
  const notFound = (message: string, body: unknown = { status: "notFound", ...provenance }): Response => fail(message, body, 404);

  // One canonical URL per page: `/wards/E05009374/` redirects to `/wards/E05009374`.
  if (/^\/[a-z]+(\/[^/]+)?\/$/.test(url.pathname)) return redirect(`${url.pathname.slice(0, -1)}${url.search}`, 308);

  const [, section, param, ...extra] = url.pathname.split("/");
  if (extra.length > 0) return notFound("There is nothing at this address.");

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

      const answer = lookupPostcode(wards, postcodes, postcode, { svg: format === "html", embedded: true });
      if (answer.structured.status !== "found") {
        return notFound(`${postcode} is not a live postcode in England or Wales.`, answer.structured);
      }
      const here = placeAt(geo, "postcode", postcode)!;
      return format === "html"
        ? page(postcodePage(answer, provenance, { details: postcodeDetails(geo, here, answer.structured), sections: sections(geo, here) }))
        : json({ ...answer.structured, ...placed(here) });
    }

    case "wards": {
      const input = decode(param ?? "");
      const code = WardCode.safeParse(input?.toUpperCase());
      if (!code.success) return notFound("That is not a ward code. They look like E05009374 (England) or W05000001 (Wales).");
      if (param !== code.data) return redirect(`/wards/${code.data}${url.search}`, 308);
      const result = neighbouringWards(wards, code.data, undefined, { svg: format === "html", embedded: true });
      if (result.structured.status !== "found") return notFound("No ward has that code. Only wards in England and Wales are covered.", result.structured);
      const here = placeAt(geo, "ward", code.data)!;
      return format === "html"
        ? page(wardPage(result, provenance, { details: details(geo, here, { first: wardFacts(result.structured) }), sections: sections(geo, here) }))
        : json({ ...result.structured, ...placed(here) });
    }

    case "areas":
    case "nations":
    case "authorities":
    case "regions":
    case "districts":
    case "sectors": {
      if (param === undefined && (section === "areas" || section === "nations")) {
        const list = section === "areas" ? areas(geo) : nations(geo);
        const title = section === "areas" ? "Postcode areas" : "Nations";
        return format === "html"
          ? page(indexPage(title, list, provenance, section === "nations" ? nationsMapHtml(geo) : undefined))
          : json({ status: "found", title, path: `/${section}`, url: `${url.origin}/${section}`, links: linksOut(url.origin, { parents: {}, contains: { [PLURAL_OF[list[0]!.level]]: list }, neighbours: {} }), ...provenance });
      }
      const level = LEVEL_OF[section]!;
      const input = decode(param ?? "");
      const here = input === undefined ? undefined : placeAt(geo, level, input);
      if (here === undefined) return notFound(`There is no ${level === "area" ? "postcode area" : level === "authority" ? "local authority" : level === "district" || level === "sector" ? `postcode ${level}` : level} with that code in England and Wales.`);
      if (param !== toSegment(here.code)) return redirect(`${here.path}${url.search}`, 308);
      return format === "html" ? page(placePage(geo, here, provenance)) : json({ status: "found", ...placed(here), ...provenance });
    }

    case "search": {
      if (param !== undefined) break;
      const query = (url.searchParams.get("q") ?? "").trim();
      if (query === "") {
        return format === "html" ? redirect("/", 302) : fail("Give a postcode, a postcode area, a ward or a local authority in q.", { status: "invalid", ...provenance }, 400);
      }
      if (query.length > MAX_QUERY) return fail(`Searches are limited to ${MAX_QUERY} characters.`, { status: "invalid", ...provenance }, 400);
      const result = searchPlaces(geo, query, levelShown(url.searchParams.get("show")));
      const only = onlyMatch(result);
      if (only !== undefined) return redirect(only.path, 302);
      const body = {
        status: result.total === 0 ? "notFound" : "found",
        query,
        groups: result.groups.map((g) => ({ level: g.level, label: g.label, total: g.total, shown: g.shown, ...(g.showAllPath === undefined ? {} : { showAllPath: g.showAllPath }), items: g.items.map((i) => ({ level: i.level, code: i.code, name: i.name, path: i.path, url: urlFor(url.origin, i), ...(i.context === undefined ? {} : { context: i.context }) })) })),
        ...provenance,
      };
      if (format !== "html") return json(body, result.total === 0 ? 404 : 200);
      return page(searchPage(result, provenance), result.total === 0 ? 404 : 200);
    }
  }
  return notFound("There is nothing at this address.");
}
