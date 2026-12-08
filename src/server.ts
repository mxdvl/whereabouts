import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import packageJson from "../package.json" with { type: "json" };
import { BASE_URL, findTyped, linksFor, linksOut, parseTyped, pathFor, placeAt, postcodesIn, urlFor } from "./places.ts";
import { searchPlaces, onlyMatch } from "./search.ts";
import type { Outlines } from "./outlines.ts";
import type { PostalShapes } from "./postal-map.ts";
import { placeMapFor } from "./place-maps.ts";
import type { PostcodeLookup } from "./postcode.ts";
import { findWard, lookupPostcode, neighbouringWards, postcodeProvenance, type WardOut, type WardResult } from "./queries.ts";
import type { WardIndex } from "./wards.ts";

const INSTRUCTIONS = `UK geography for England and Wales: electoral wards, which wards border which, and which ward a postcode is in.
Ward names are not unique ("Abbey" is 12 wards): if a name is ambiguous the tools return candidates; call again with authority (the local authority name) or the ward code.
Neighbours are wards whose boundaries share a stretch of edge in ONS boundary data; wards separated by water are not neighbours.
Every place a result mentions comes with a page URL (url fields): show these to people so they can open the page and follow links to neighbouring, parent and child places.
To search every level at once (a name, a code or part of a postcode) use find_place. Postcode areas (E), districts (E9) and sectors (E9 5) are described by postcode_area.
Postcodes are matched to wards from the ONS postcode lookup; use find_postcode for "where is this postcode".
Every result states the boundary vintage and the attribution that must accompany it.`;

const WardShape = z.object({
  code: z.string().describe("ONS GSS ward code, e.g. E05009374"),
  name: z.string(),
  nameCy: z.string().optional().describe("Welsh name, if any"),
  authority: z.string().describe("Local authority district the ward is in"),
  authorityCode: z.string(),
  url: z.string().optional().describe("Page for this ward"),
  authorityUrl: z.string().optional().describe("Page for its local authority"),
});

const outputSchema = {
  status: z.enum(["found", "ambiguous", "notFound"]),
  ward: WardShape.optional(),
  neighbours: z.array(WardShape).optional().describe("Neighbouring wards, sorted by code"),
  candidates: z.array(WardShape).optional().describe("Matching wards when the query was ambiguous"),
  totalCandidates: z.number().optional(),
  url: z.string().optional().describe("Page for the ward found"),
  vintage: z.string().describe("Boundary vintage, YYYY-MM"),
  attribution: z.array(z.string()).describe("Statements that must accompany any use of this data"),
};

const describe = (ward: WardOut) => `${ward.name} (${ward.authority}, ${ward.code})`;

/** SVG text to PNG bytes: native resvg on Node, resvg-wasm on Workers. */
export type Rasterise = (svg: string) => Uint8Array;

export type ServerOptions = Readonly<{
  wards: WardIndex;
  postcodes: PostcodeLookup;
  rasterise: Rasterise;
  /** Authority, region and nation outlines, for the maps of those places and of postcode areas, districts and sectors. */
  outlines?: Outlines;
  /** Postal outlines derived from Output Areas, for the maps of areas, districts and sectors. */
  postal?: PostalShapes;
  /** Where the pages live, for the URLs in results. Defaults to the public site. */
  baseUrl?: string;
}>;

const MAX_LISTED = 50;

/** Text for a ward result that is not a single ward. */
function unresolvedText(query: string, result: Exclude<WardResult, { status: "found" }>): string {
  if (result.status === "notFound") {
    return `No ward matches "${query}". Check the spelling, or try a shorter part of the name. Only wards in England and Wales are covered.`;
  }
  const { candidates, totalCandidates } = result;
  const more = totalCandidates > candidates.length ? ` (showing ${candidates.length} of ${totalCandidates})` : "";
  return `"${query}" matches ${totalCandidates} wards${more}. Call again with authority (a local authority name) or a ward code:\n${candidates.map((c) => `- ${describe(c)}`).join("\n")}`;
}

const png = (rasterise: Rasterise, svg: string) => ({
  type: "image" as const,
  data: Buffer.from(rasterise(svg)).toString("base64"),
  mimeType: "image/png",
});

/** `1 ward`, `2 wards`: the singular for one. */
const count = (n: number, word: string, plural = `${word}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? word : plural}`;

export function createServer({ wards: index, postcodes, rasterise, outlines, postal, baseUrl = BASE_URL }: ServerOptions): McpServer {
  const geo = { wards: index, postcodes, ...(outlines === undefined ? {} : { outlines }), ...(postal === undefined ? {} : { postal }) };
  const wardUrl = (code: string) => `${baseUrl.replace(/\/+$/, "")}${pathFor("ward", code)}`;
  const authorityUrl = (code: string) => `${baseUrl.replace(/\/+$/, "")}${pathFor("authority", code)}`;
  const withUrls = (ward: WardOut): WardOut & { url: string; authorityUrl: string } => ({ ...ward, url: wardUrl(ward.code), authorityUrl: authorityUrl(ward.authorityCode) });
  /** Add page URLs to every ward a ward result mentions. */
  const linked = (result: WardResult): WardResult & { url?: string } =>
    result.status === "found"
      ? { ...result, ward: withUrls(result.ward), url: wardUrl(result.ward.code), ...(result.neighbours === undefined ? {} : { neighbours: result.neighbours.map(withUrls) }) }
      : result.status === "ambiguous"
        ? { ...result, candidates: result.candidates.map(withUrls) }
        : result;

  const server = new McpServer({ name: "whereabouts", version: packageJson.version }, { instructions: INSTRUCTIONS });
  const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

  server.registerTool(
    "find_ward",
    {
      title: "Find a ward",
      description: "Look up electoral wards in England and Wales by name (English or Welsh) or code, optionally narrowed to a local authority. Returns the matching wards with their codes. Wards only: find_place searches every level (postcodes, sectors, districts, areas, wards, local authorities, regions, nations).",
      inputSchema: {
        name: z.string().min(1).describe("Ward name or part of it, e.g. 'Hackney Wick', or a ward code"),
        authority: z.string().optional().describe("Local authority name to narrow the search, e.g. 'Hackney'"),
      },
      outputSchema,
      annotations,
    },
    async ({ name, authority }) => {
      const result = findWard(index, name, authority);
      const text = result.status === "found" ? `${describe(result.ward)}\n${wardUrl(result.ward.code)}` : unresolvedText(name, result);
      return { content: [{ type: "text", text }], structuredContent: linked(result) };
    },
  );

  server.registerTool(
    "neighbouring_wards",
    {
      title: "Neighbouring wards",
      description: "List the wards that border a given ward in England and Wales, with a map in a consistent style. Accepts a ward name or code; if the name is ambiguous, returns candidates to choose from.",
      inputSchema: {
        ward: z.string().min(1).describe("Ward name, e.g. 'Hackney Wick', or ward code, e.g. 'E05009374'"),
        authority: z.string().optional().describe("Local authority name, to disambiguate, e.g. 'Hackney'"),
        svg: z.boolean().optional().describe("Also return the map as SVG text (large). Default false; a PNG is always included"),
      },
      outputSchema,
      annotations,
    },
    async ({ ward: query, authority, svg }) => {
      const { structured: plain, svg: markup } = neighbouringWards(index, query, authority, { outlines });
      if (plain.status !== "found") {
        return { content: [{ type: "text", text: unresolvedText(query, plain) }], structuredContent: linked(plain) };
      }
      const structured = linked(plain) as typeof plain & { url: string };
      if (markup === undefined) throw new Error("neighbouringWards returned no map for a found ward");
      const { ward, neighbours = [], attribution } = structured;
      const list = neighbours.length === 0
        ? `${describe(ward)} has no neighbouring wards in the boundary data (for example an island).`
        : `${describe(ward)} has ${neighbours.length} neighbouring ${neighbours.length === 1 ? "ward" : "wards"}:\n${neighbours.map((w) => `- ${describe(w)} ${wardUrl(w.code)}`).join("\n")}`;
      return {
        content: [
          { type: "text", text: `${structured.url}\n${list}\n\n${attribution.join("\n")}` },
          png(rasterise, markup),
          ...(svg ? [{ type: "text" as const, text: markup }] : []),
        ],
        structuredContent: structured,
      };
    },
  );

  const postcodeOutput = {
    status: z.enum(["found", "notFound", "invalid"]),
    postcode: z.string().optional().describe("Canonical form, e.g. E9 5QT"),
    sector: z.string().optional().describe("e.g. E9 5"),
    district: z.string().optional().describe("e.g. E9"),
    area: z.string().optional().describe("e.g. E"),
    ward: WardShape.optional(),
    wardCode: z.string().optional().describe("Ward code, when the ward has no boundary in our data"),
    location: z.object({ latitude: z.number(), longitude: z.number() }).optional().describe("WGS84, 5 decimal places (about 1 m)"),
    pages: z.record(z.string(), z.string()).optional().describe("Page URLs: postcode, sector, district, area, ward, authority; or for a bare area/district/sector typed by mistake, the postcode_area page"),
    links: z.object({ findThatPostcode: z.string(), openStreetMap: z.string() }).optional(),
    vintage: z.object({ wards: z.string(), postcodes: z.string() }).describe("Boundary and postcode lookup vintages, YYYY-MM"),
    attribution: z.array(z.string()),
  };

  server.registerTool(
    "find_postcode",
    {
      title: "Find a postcode",
      description: "Where is this postcode? Returns the ward and local authority it is in, its sector and district, its location, links to findthatpostcode and OpenStreetMap, and a map of the ward and its neighbours with the postcode marked. England and Wales only.",
      inputSchema: { postcode: z.string().min(1).describe("A UK postcode in any case or spacing, e.g. 'E9 5QT' or 'e95qt'") },
      outputSchema: postcodeOutput,
      annotations,
    },
    async ({ postcode: input }) => {
      const { structured, svg } = lookupPostcode(index, postcodes, input, { outlines });
      if (structured.status === "invalid") {
        const typed = findTyped(geo, input);
        if (typed !== undefined && typed.level !== "postcode") {
          const text = `"${input}" is a postcode ${typed.level}, not a full postcode. Use postcode_area with "${typed.code}" for its breakdown. Page: ${urlFor(baseUrl, typed)}`;
          return { content: [{ type: "text", text }], structuredContent: { ...structured, pages: { [typed.level]: urlFor(baseUrl, typed) } } };
        }
        const text = `"${input}" is not a valid UK postcode. It looks like E9 5QT or SW1A 1AA.`;
        return { content: [{ type: "text", text }], structuredContent: structured };
      }
      if (structured.status === "notFound") {
        const text = `${structured.postcode} is not a live postcode in England or Wales (Scotland and Northern Ireland are not covered, and the postcode may be terminated or not exist).`;
        return { content: [{ type: "text", text }], structuredContent: structured };
      }

      const { postcode, ward, wardCode, location, links, sector, district, area, attribution } = structured;
      const pages = {
        postcode: urlFor(baseUrl, placeAt(geo, "postcode", postcode)!),
        sector: urlFor(baseUrl, placeAt(geo, "sector", sector)!),
        district: urlFor(baseUrl, placeAt(geo, "district", district)!),
        area: urlFor(baseUrl, placeAt(geo, "area", area)!),
        ...(ward === undefined ? {} : { ward: wardUrl(ward.code), authority: authorityUrl(ward.authorityCode) }),
      };
      const where = ward ? `${ward.name} ward, ${ward.authority} (${ward.code})` : `ward ${wardCode}`;
      const text = [
        `${postcode} is in ${where}.`,
        `Sector ${sector}, district ${district}. Location ${location.latitude}, ${location.longitude}.`,
        `Page: ${pages.postcode}`,
        `More: ${links.findThatPostcode}`,
        "",
        ...attribution,
      ].join("\n");
      return {
        content: [{ type: "text", text }, ...(svg === undefined ? [] : [png(rasterise, svg)])],
        structuredContent: { ...structured, pages },
      };
    },
  );

  const PlaceShape = z.object({ level: z.string(), code: z.string(), name: z.string(), path: z.string(), url: z.string(), context: z.string().optional() });
  server.registerTool(
    "find_place",
    {
      title: "Find a place",
      description: "Search every level at once: a postcode, a postcode sector, district or area (E9 5, BN1, BN), a ward, a local authority, a region or a nation, by name (English or Welsh) or code. Returns every match grouped by level, each with a page URL. Names match exactly, at the start of a word, or inside a word (listed last). Places inside another match are not listed separately.",
      inputSchema: { query: z.string().min(1).max(100).describe("e.g. 'BN', 'E9 5', 'Cardiff', 'Hackney Wick' or a GSS code") },
      outputSchema: {
        status: z.enum(["found", "notFound"]),
        query: z.string(),
        groups: z.array(z.object({ level: z.string(), label: z.string(), total: z.number(), shown: z.number(), showAllPath: z.string().optional().describe("Page that lists every item of the group, when shown is less than total"), items: z.array(PlaceShape).describe("At most 25; total is the full count") })),
        vintage: z.object({ wards: z.string(), postcodes: z.string() }),
        attribution: z.array(z.string()),
      },
      annotations,
    },
    async ({ query }) => {
      const result = searchPlaces(geo, query);
      const groups = result.groups.map((g) => ({
        level: g.level, label: g.label, total: g.total, shown: g.shown, ...(g.showAllPath === undefined ? {} : { showAllPath: g.showAllPath }),
        items: g.items.map((i) => ({ level: i.level, code: i.code, name: i.name, path: i.path, url: urlFor(baseUrl, i), ...(i.context === undefined ? {} : { context: i.context }) })),
      }));
      const provenance = postcodeProvenance(index, postcodes);
      const text = result.total === 0
        ? `Nothing matches "${query}". Try a postcode, a postcode area like BN, a ward or a local authority in England or Wales.`
        : [`${result.total} matches for "${query}":`, ...groups.map((g) => `${g.label}${g.total > g.shown ? `, first ${g.shown} of ${g.total}` : ""}:\n${g.items.slice(0, 5).map((i) => `- ${i.name} ${i.url}`).join("\n")}`)].join("\n");
      const only = onlyMatch(result);
      const found = only === undefined ? undefined : placeAt(geo, only.level, only.code);
      const map = found === undefined ? undefined : placeMapFor(geo, found);
      return { content: [{ type: "text", text: map?.caption === undefined ? text : `${text}\n${map.caption}` }, ...(map === undefined ? [] : [png(rasterise, map.svg)])], structuredContent: { status: result.total === 0 ? "notFound" : "found", query, groups, ...provenance } };
    },
  );

  const LinkShape = z.object({ level: z.string(), code: z.string(), name: z.string(), path: z.string(), url: z.string(), count: z.number().optional(), unit: z.string().optional() });
  server.registerTool(
    "postcode_area",
    {
      title: "Postcode area, district or sector",
      description: "Describe a postcode area (E), district (E9) or sector (E9 5), in any case or spacing: how many postcodes, districts or sectors it holds, which wards and local authorities it covers, and links (page URLs) to its parent, children and related places. England and Wales only.",
      inputSchema: { code: z.string().min(1).describe("An area, district or sector, e.g. 'E', 'e9' or 'E9 5'") },
      outputSchema: {
        status: z.enum(["found", "notFound", "invalid"]),
        level: z.enum(["area", "district", "sector"]).optional(),
        code: z.string().optional().describe("Canonical form, e.g. E9 5"),
        url: z.string().optional(),
        counts: z.object({ postcodes: z.number(), children: z.number(), wards: z.number().optional(), authorities: z.number() }).optional(),
        wards: z.array(LinkShape).optional().describe(`Wards its postcodes fall in with postcode counts (first ${MAX_LISTED})`),
        authorities: z.array(LinkShape).optional(),
        links: z.object({ parents: z.record(z.string(), LinkShape), contains: z.record(z.string(), z.array(LinkShape)), neighbours: z.record(z.string(), z.array(LinkShape)) }).optional().describe(`parents by level, contains by plural level (each list capped at ${MAX_LISTED}; counts.children is the total), neighbours by plural level`),
        vintage: z.object({ wards: z.string(), postcodes: z.string() }),
        attribution: z.array(z.string()),
      },
      annotations,
    },
    async ({ code }) => {
      const provenance = postcodeProvenance(index, postcodes);
      const typed = parseTyped(code);
      if (typed === undefined || typed.level === "postcode") {
        const text = typed?.level === "postcode" ? `"${code}" is a full postcode: use find_postcode.` : `"${code}" is not a postcode area, district or sector. It looks like E, E9 or E9 5.`;
        return { content: [{ type: "text", text }], structuredContent: { status: "invalid", ...provenance } };
      }
      const here = findTyped(geo, code);
      if (here === undefined || here.level === "postcode") {
        return { content: [{ type: "text", text: `No postcode ${typed.level} "${code}" in England or Wales.` }], structuredContent: { status: "notFound", ...provenance } };
      }
      const { links, postcodesTotal } = linksFor(geo, here);
      const cap = <T>(list: readonly T[] | undefined) => (list ?? []).slice(0, MAX_LISTED);
      const capped = Object.fromEntries(Object.entries(links.contains).map(([key, list]) => [key, cap(list)]));
      const out = linksOut(baseUrl, { ...links, contains: capped });
      const wardsIn = out.contains.wards ?? [];
      const authoritiesIn = out.contains.authorities ?? [];
      const childKey = here.level === "area" ? "districts" : here.level === "district" ? "sectors" : "postcodes";
      const counts = {
        postcodes: postcodesIn(geo, here).length,
        children: postcodesTotal ?? links.contains[childKey]?.length ?? 0,
        ...(here.level === "area" ? {} : { wards: links.contains.wards?.length ?? 0 }),
        authorities: links.contains.authorities?.length ?? 0,
      };
      const map = placeMapFor(geo, here);
      const text = [
        `${here.level[0]!.toUpperCase()}${here.level.slice(1)} ${here.code}: ${count(counts.postcodes, "postcode")}${here.level === "sector" ? "" : `, ${count(counts.children, childKey.replace(/s$/, ""))}`}${counts.wards === undefined ? "" : `, ${count(counts.wards, "ward")}`}, ${count(counts.authorities, "local authority", "local authorities")}.`,
        `Page: ${urlFor(baseUrl, here)}`,
        ...(authoritiesIn.length === 0 ? [] : [`Authorities: ${authoritiesIn.slice(0, 10).map((a) => `${a.name} ${a.url}`).join("; ")}`]),
        ...(map?.caption === undefined ? [] : [map.caption]),
        "",
        ...provenance.attribution,
      ].join("\n");
      return {
        content: [{ type: "text", text }, ...(map === undefined ? [] : [png(rasterise, map.svg)])],
        structuredContent: { status: "found", level: here.level, code: here.code, url: urlFor(baseUrl, here), counts, wards: wardsIn, authorities: authoritiesIn, links: out, ...provenance },
      };
    },
  );

  return server;
}
