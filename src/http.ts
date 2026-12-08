/**
 * Web-standard request handler for the human-facing pages and JSON data
 * routes. No node:* imports, so it runs on Workers and in Node tests.
 * `/mcp` is handled elsewhere.
 */
import { EXAMPLES, jsonExample } from "./examples.ts";
import { WardCode } from "./codes.ts";
import { html, toString, type Html } from "./html.ts";
import { details, type Row, indexPage, placePage, sections } from "./pages-places.ts";
import { indexMapHtml } from "./place-maps.ts";
import type { Outlines } from "./outlines.ts";
import type { PostalShapes } from "./postal-map.ts";
import { areas, linksFor, linksOut, nations, placeAt, levelOfPath, PLURAL_OF, urlFor, type Geography, type Place } from "./places.ts";
import { landingPage, notFoundPage, postcodePage, searchPage, wardPage, type Provenance } from "./pages.ts";
import { parsePostcode, type PostcodeLookup } from "./postcode.ts";
import { lookupPostcode, neighbouringWards, postcodeProvenance, type PostcodeResult, type WardResult } from "./queries.ts";
import { levelShown, onlyMatch, searchPlaces } from "./search.ts";
import type { WardIndex } from "./wards.ts";

export type Deps = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup; outlines?: Outlines; postal?: PostalShapes }>;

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

/** Redirects do not depend on `Accept`. Only search uses one (302, not cached): there is one URL per place and no alias for any other. */
const redirect = (location: string, status: 302): Response =>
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

async function route(request: Request, { wards, postcodes, outlines, postal }: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const format = preferredFormat(request.headers.get("accept"));
  const provenance = postcodeProvenance(wards, postcodes);
  const geo = { wards, postcodes, ...(outlines === undefined ? {} : { outlines }), ...(postal === undefined ? {} : { postal }) };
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

  const [, section, param, ...extra] = url.pathname.split("/");
  if (extra.length > 0) return notFound("There is nothing at this address.");

  switch (section) {
    case "":
      if (param !== undefined) break;
      return format === "html" ? page(landingPage(url.origin, provenance)) : plain(landingText(url.origin, provenance));

    case "administrative":
    case "postal": {
      if (param === undefined) {
        const list = section === "postal" ? areas(geo) : nations(geo);
        const title = section === "postal" ? "Postcode areas" : "Nations";
        return format === "html"
          ? page(indexPage(title, list, provenance, indexMapHtml(geo, section === "postal" ? "areas" : "nations")))
          : json({ status: "found", title, path: `/${section}`, url: `${url.origin}/${section}`, links: linksOut(url.origin, { parents: {}, contains: { [PLURAL_OF[list[0]!.level]]: list }, neighbours: {} }), ...provenance });
      }
      const input = decode(param);
      const level = input === undefined ? undefined : levelOfPath(section, input);
      if (input === undefined || level === undefined) {
        return section === "postal"
          ? notFound("That is not a postcode area, district, sector or postcode. They look like /postal/hp, /postal/hp11, /postal/hp11-1 and /postal/hp11-1aa.", { status: "invalid", ...provenance })
          : notFound("That is not a place code. Administrative codes look like E05009374 (a ward) or E09000012 (a local authority).");
      }

      if (level === "postcode") {
        const postcode = parsePostcode(input.replaceAll("-", " "));
        if (postcode === undefined) return notFound("That is not a valid UK postcode. It looks like /postal/e9-5qt.", { status: "invalid", ...provenance });
        const answer = lookupPostcode(wards, postcodes, postcode, { svg: format === "html", embedded: true, outlines });
        if (answer.structured.status !== "found") return notFound(`${postcode} is not a live postcode in England or Wales.`, answer.structured);
        const here = placeAt(geo, "postcode", postcode)!;
        return format === "html"
          ? page(postcodePage(answer, provenance, { details: postcodeDetails(geo, here, answer.structured), sections: sections(geo, here) }))
          : json({ ...answer.structured, ...placed(here) });
      }

      if (level === "ward") {
        const code = WardCode.parse(input);
        const result = neighbouringWards(wards, code, undefined, { svg: format === "html", embedded: true, outlines });
        if (result.structured.status !== "found") return notFound("No ward has that code. Only wards in England and Wales are covered.", result.structured);
        const here = placeAt(geo, "ward", code)!;
        return format === "html"
          ? page(wardPage(result, provenance, { details: details(geo, here, { first: wardFacts(result.structured) }), sections: sections(geo, here) }))
          : json({ ...result.structured, ...placed(here) });
      }

      const here = placeAt(geo, level, input.replaceAll("-", " "));
      if (here === undefined || here.path !== url.pathname) return notFound(`There is no ${level === "area" ? "postcode area" : level === "authority" ? "local authority" : level === "district" || level === "sector" ? `postcode ${level}` : level} with that code in England and Wales.`);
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
