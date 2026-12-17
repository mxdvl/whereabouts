/**
 * Web-standard request handler for what the Worker answers itself: JSON (`<path>.json`), postcode pages, search and
 * the landing page. Place pages and maps are pre-built static assets (`pipeline/site.ts`) that never reach it; a place
 * page asked for here (no asset, for example in `wrangler dev` before `mise run site`) has no map, because the Worker
 * has 10 ms of CPU and holds no geometry. No node:* imports, so it runs on Workers and in Node tests. `/mcp` is elsewhere.
 */
import { EXAMPLES, jsonExample } from "./examples.ts";
import { WardCode } from "./codes.ts";
import { html, toString, type Html } from "./html.ts";
import { details, type Row, indexPage, placePage, sections } from "./pages-places.ts";
import { areas, linksFor, linksOut, nations, placeAt, levelOfPath, PLURAL_OF, urlFor, type Geography, type Place } from "./places.ts";
import { landingPage, notFoundPage, postcodePage, searchPage, wardPage, type Provenance } from "./pages.ts";
import { parsePostcode, type PostcodeLookup } from "./postcode.ts";
import { lookupPostcode, neighbouringWards, postcodeProvenance, type PostcodeResult, type WardResult } from "./queries.ts";
import { levelShown, onlyMatch, searchPlaces } from "./search.ts";
import type { WardIndex } from "./wards.ts";

export type Deps = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup }>;

export const SECURITY = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
} as const;
const CACHE = { "cache-control": "public, max-age=3600" } as const;
const MAX_QUERY = 100;

/** Pages are HTML; the JSON of any of them is the same path with `.json` on the end (assets cannot negotiate on `Accept`). */
type Format = "html" | "json";

const page = (body: Html, status = 200): Response =>
  new Response(toString(body), {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...SECURITY, ...(status === 200 ? CACHE : {}) },
  });

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { "x-content-type-options": "nosniff", ...(status === 200 ? CACHE : {}) } });

/** Only search redirects (302, not cached): there is one URL per place and no alias for any other. */
const redirect = (location: string, status: 302): Response =>
  new Response(null, { status, headers: { location, "x-content-type-options": "nosniff", ...(status === 302 ? { "cache-control": "no-store" } : {}) } });

const plain = (text: string, status = 200): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff", ...(status === 200 ? CACHE : {}) } });

const landingText = (origin: string, provenance: Provenance) => `@mxdvl/whereabouts: UK geography for MCP clients (England and Wales).

Try it (open in a browser):
${EXAMPLES.map((e) => `  ${origin}${e.path}  ${e.note}`).join("\n")}

Scripts get JSON from the same paths with .json on the end:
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

/** Every response points at the machine-readable description of the service and the dataset. */
export const DISCOVERY = { link: '</llms.txt>; rel="describedby"' } as const;

/** Postcode pages are thin and derived from the dataset: search engines should not index them. */
const NOINDEX = { "x-robots-tag": "noindex" } as const;

/** Strip the body for HEAD, keeping status and headers; add the discovery `Link` and, for postcode pages, `X-Robots-Tag`. */
export async function handle(request: Request, deps: Deps): Promise<Response> {
  const response = await route(request, deps);
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(DISCOVERY)) headers.set(name, value);
  if (new URL(request.url).pathname.startsWith("/postcode/")) for (const [name, value] of Object.entries(NOINDEX)) headers.set(name, value);
  return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers });
}

async function route(request: Request, { wards, postcodes }: Deps): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }

  const format: Format = url.pathname.endsWith(".json") ? "json" : "html";
  /** The path without `.json`: `/administrative/E05009374.json` is the data of `/administrative/E05009374`. */
  const pathname = format === "json" ? url.pathname.slice(0, -".json".length) : url.pathname;
  const provenance = postcodeProvenance(wards, postcodes);
  const geo = { wards, postcodes };
  /** What every JSON page adds: where it is and every link out. */
  const placed = (target: Place) => {
    const { links, postcodesTotal } = linksFor(geo, target);
    return {
      level: target.level,
      code: target.code,
      name: target.name,
      path: target.path,
      url: urlFor(url.origin, target),
      json: `${urlFor(url.origin, target)}.json`,
      links: linksOut(url.origin, links),
      ...(postcodesTotal !== undefined && postcodesTotal > (links.contains.postcodes?.length ?? 0) ? { postcodesTotal } : {}),
    };
  };
  const fail = (message: string, body: unknown, status: 400 | 404): Response =>
    format === "html" ? page(notFoundPage(message, provenance, status === 400 ? "Bad request" : "Not found"), status) : json({ ...(body as object), message }, status);
  const notFound = (message: string, body: unknown = { status: "notFound", ...provenance }): Response => fail(message, body, 404);

  if (url.pathname === "/index.txt") return plain(landingText(url.origin, provenance));
  const [, section, param, ...extra] = pathname.split("/");
  if (extra.length > 0) return notFound("There is nothing at this address.");

  switch (section) {
    case "":
      if (param !== undefined) break;
      return page(landingPage(url.origin, provenance));

    case "postcode": {
      if (param === undefined) return notFound("There is nothing at this address. Postcodes look like /postcode/e9-5qt.");
      const input = decode(param);
      if (input === undefined || levelOfPath("postcode", input) !== "postcode") return notFound("That is not a postcode. It looks like /postcode/e9-5qt.", { status: "invalid", ...provenance });
      const postcode = parsePostcode(input.replaceAll("-", " "));
      if (postcode === undefined) return notFound("That is not a valid UK postcode. It looks like /postcode/e9-5qt.", { status: "invalid", ...provenance });
      const answer = lookupPostcode(wards, postcodes, postcode);
      if (answer.structured.status !== "found") return notFound(`${postcode} is not a live postcode in England or Wales.`, answer.structured);
      const here = placeAt(geo, "postcode", postcode)!;
      return format === "html"
        ? page(postcodePage(answer, provenance, { details: postcodeDetails(geo, here, answer.structured), sections: sections(geo, here) }))
        : json({ ...answer.structured, ...placed(here) });
    }

    case "administrative":
    case "postal": {
      if (param === undefined) {
        const list = section === "postal" ? areas(geo) : nations(geo);
        const title = section === "postal" ? "Postcode areas" : "Nations";
        return format === "html"
          ? page(indexPage(title, list, provenance))
          : json({ status: "found", title, path: `/${section}`, url: `${url.origin}/${section}`, json: `${url.origin}/${section}.json`, links: linksOut(url.origin, { parents: {}, contains: { [PLURAL_OF[list[0]!.level]]: list }, neighbours: {} }), ...provenance });
      }
      const input = decode(param);
      const level = input === undefined ? undefined : levelOfPath(section, input);
      if (input === undefined || level === undefined) {
        return section === "postal"
          ? notFound("That is not a postcode area, district or sector. They look like /postal/hp, /postal/hp11 and /postal/hp11-1.", { status: "invalid", ...provenance })
          : notFound("That is not a place code. Administrative codes look like E05009374 (a ward) or E09000012 (a local authority).");
      }

      if (level === "ward") {
        const code = WardCode.parse(input);
        const result = neighbouringWards(wards, code);
        if (result.structured.status !== "found") return notFound("No ward has that code. Only wards in England and Wales are covered.", result.structured);
        const here = placeAt(geo, "ward", code)!;
        return format === "html"
          ? page(wardPage(result, provenance, { details: details(geo, here, { first: wardFacts(result.structured) }), sections: sections(geo, here) }))
          : json({ ...result.structured, ...placed(here) });
      }

      const here = placeAt(geo, level, input.replaceAll("-", " "));
      if (here === undefined || here.path !== pathname) return notFound(`There is no ${level === "area" ? "postcode area" : level === "authority" ? "local authority" : level === "district" || level === "sector" ? `postcode ${level}` : level} with that code in England and Wales.`);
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
      if (only !== undefined) return redirect(format === "json" ? `${only.path}.json` : only.path, 302);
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
