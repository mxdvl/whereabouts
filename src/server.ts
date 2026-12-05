import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { WardCode } from "./codes.ts";
import { toBng } from "./bng.ts";
import { parsePostcode, postcodeParts, type PostcodeLookup } from "./postcodes.ts";
import { renderNeighbourMap } from "./render.ts";
import type { Ward } from "./ward.ts";
import type { WardIndex } from "./wards.ts";

const INSTRUCTIONS = `UK geography for England and Wales: electoral wards, which wards border which, and which ward a postcode is in.
Ward names are not unique ("Abbey" is 12 wards): if a name is ambiguous the tools return candidates; call again with authority (the local authority name) or the ward code.
Neighbours are wards whose boundaries share a stretch of edge in ONS boundary data; wards separated by water are not neighbours.
Postcodes are matched to wards from the ONS postcode lookup; use find_postcode for "where is this postcode".
Every result states the boundary vintage and the attribution that must accompany it.`;

const WardOut = z.object({
  code: z.string().describe("ONS GSS ward code, e.g. E05009374"),
  name: z.string(),
  nameCy: z.string().optional().describe("Welsh name, if any"),
  authority: z.string().describe("Local authority district the ward is in"),
  authorityCode: z.string(),
});
type WardOut = z.infer<typeof WardOut>;

const outputSchema = {
  status: z.enum(["found", "ambiguous", "notFound"]),
  ward: WardOut.optional(),
  neighbours: z.array(WardOut).optional().describe("Neighbouring wards, sorted by code"),
  candidates: z.array(WardOut).optional().describe("Matching wards when the query was ambiguous"),
  totalCandidates: z.number().optional(),
  vintage: z.string().describe("Boundary vintage, YYYY-MM"),
  attribution: z.array(z.string()).describe("Statements that must accompany any use of this data"),
};

const MAX_CANDIDATES = 25;

const describe = (ward: WardOut) => `${ward.name} (${ward.authority}, ${ward.code})`;

function toOut(ward: Ward): WardOut {
  return {
    code: ward.code,
    name: ward.name,
    ...(ward.nameCy === undefined ? {} : { nameCy: ward.nameCy }),
    authority: ward.ladName,
    authorityCode: ward.lad,
  };
}

type Resolution =
  | Readonly<{ status: "found"; ward: Ward }>
  | Readonly<{ status: "ambiguous"; matches: readonly Ward[] }>
  | Readonly<{ status: "notFound" }>;

/** A ward code, or a name optionally narrowed by authority. */
function resolve(index: WardIndex, query: string, authority?: string): Resolution {
  const code = WardCode.safeParse(query.trim().toUpperCase());
  const matches = code.success ? [index.get(code.data)].filter((w) => w !== undefined) : index.search(query, authority);
  const [only, ...rest] = matches;
  if (only === undefined) return { status: "notFound" };
  return rest.length === 0 ? { status: "found", ward: only } : { status: "ambiguous", matches };
}

/** SVG text to PNG bytes: native resvg on Node, resvg-wasm on Workers. */
export type Rasterise = (svg: string) => Uint8Array;

export type ServerOptions = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup; rasterise: Rasterise }>;

export function createServer({ wards: index, postcodes, rasterise }: ServerOptions): McpServer {
  const server = new McpServer({ name: "whereabouts", version: "0.0.1" }, { instructions: INSTRUCTIONS });
  const provenance = { vintage: index.vintage.toString(), attribution: [...index.attribution] };
  const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

  const unresolved = (query: string, resolution: Exclude<Resolution, { status: "found" }>) => {
    if (resolution.status === "notFound") {
      const text = `No ward matches "${query}". Check the spelling, or try a shorter part of the name. Only wards in England and Wales are covered.`;
      return { content: [{ type: "text" as const, text }], structuredContent: { status: "notFound" as const, ...provenance } };
    }
    const candidates = resolution.matches.slice(0, MAX_CANDIDATES).map(toOut);
    const more = resolution.matches.length > candidates.length ? ` (showing ${candidates.length} of ${resolution.matches.length})` : "";
    const text = `"${query}" matches ${resolution.matches.length} wards${more}. Call again with authority (a local authority name) or a ward code:\n${candidates.map((c) => `- ${describe(c)}`).join("\n")}`;
    return {
      content: [{ type: "text" as const, text }],
      structuredContent: { status: "ambiguous" as const, candidates, totalCandidates: resolution.matches.length, ...provenance },
    };
  };

  server.registerTool(
    "find_ward",
    {
      title: "Find a ward",
      description: "Look up electoral wards in England and Wales by name (English or Welsh) or code, optionally narrowed to a local authority. Returns the matching wards with their codes.",
      inputSchema: {
        name: z.string().min(1).describe("Ward name or part of it, e.g. 'Hackney Wick', or a ward code"),
        authority: z.string().optional().describe("Local authority name to narrow the search, e.g. 'Hackney'"),
      },
      outputSchema,
      annotations,
    },
    async ({ name, authority }) => {
      const resolution = resolve(index, name, authority);
      if (resolution.status === "found") {
        const ward = toOut(resolution.ward);
        return { content: [{ type: "text", text: describe(ward) }], structuredContent: { status: "found", ward, ...provenance } };
      }
      return unresolved(name, resolution);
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
      const resolution = resolve(index, query, authority);
      if (resolution.status !== "found") return unresolved(query, resolution);

      const { ward } = resolution;
      const neighbours = ward.neighbours.map((code) => index.get(code)).filter((w) => w !== undefined).map(toOut);
      const focus = toOut(ward);

      const list = neighbours.length === 0
        ? `${describe(focus)} has no neighbouring wards in the boundary data (for example an island).`
        : `${describe(focus)} has ${neighbours.length} neighbouring ${neighbours.length === 1 ? "ward" : "wards"}:\n${neighbours.map((w) => `- ${describe(w)}`).join("\n")}`;

      const markup = renderNeighbourMap({
        title: `${focus.name}, ${focus.authority}`,
        subtitle: `${neighbours.length} neighbouring ${neighbours.length === 1 ? "ward" : "wards"} · boundaries ${provenance.vintage}`,
        focus: { name: focus.name, outline: index.outline(ward.code).geometry },
        neighbours: ward.neighbours.map((code) => ({ name: index.get(code)!.name, outline: index.outline(code).geometry })),
        attribution: provenance.attribution,
      });

      return {
        content: [
          { type: "text", text: `${list}\n\n${provenance.attribution.join("\n")}` },
          { type: "image", data: Buffer.from(rasterise(markup)).toString("base64"), mimeType: "image/png" },
          ...(svg ? [{ type: "text" as const, text: markup }] : []),
        ],
        structuredContent: { status: "found", ward: focus, neighbours, ...provenance },
      };
    },
  );

  const postcodeOutput = {
    status: z.enum(["found", "notFound", "invalid"]),
    postcode: z.string().optional().describe("Canonical form, e.g. E9 5QT"),
    sector: z.string().optional().describe("e.g. E9 5"),
    district: z.string().optional().describe("e.g. E9"),
    area: z.string().optional().describe("e.g. E"),
    ward: WardOut.optional(),
    wardCode: z.string().optional().describe("Ward code, when the ward has no boundary in our data"),
    location: z.object({ latitude: z.number(), longitude: z.number() }).optional().describe("WGS84, 5 decimal places (about 1 m)"),
    links: z.object({ findThatPostcode: z.string(), openStreetMap: z.string() }).optional(),
    vintage: z.object({ wards: z.string(), postcodes: z.string() }).describe("Boundary and postcode lookup vintages, YYYY-MM"),
    attribution: z.array(z.string()),
  };
  const postcodeProvenance = {
    vintage: { wards: index.vintage.toString(), postcodes: postcodes.vintage.toString() },
    attribution: [...new Set([...index.attribution, ...postcodes.attribution])],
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
      const postcode = parsePostcode(input);
      if (postcode === undefined) {
        const text = `"${input}" is not a valid UK postcode. It looks like E9 5QT or SW1A 1AA.`;
        return { content: [{ type: "text", text }], structuredContent: { status: "invalid" as const, ...postcodeProvenance } };
      }
      const record = postcodes.find(postcode);
      if (record === undefined) {
        const text = `${postcode} is not a live postcode in England or Wales (Scotland and Northern Ireland are not covered, and the postcode may be terminated or not exist).`;
        return { content: [{ type: "text", text }], structuredContent: { status: "notFound" as const, postcode, ...postcodeProvenance } };
      }

      const { latitude, longitude } = record;
      const compact = postcode.replace(" ", "");
      const links = {
        findThatPostcode: `https://findthatpostcode.uk/postcodes/${compact}.html`,
        openStreetMap: `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`,
      };
      const parts = postcodeParts(postcode);
      const ward = index.get(record.ward);
      const where = ward ? `${ward.name} ward, ${ward.ladName} (${ward.code})` : `ward ${record.ward}`;
      const text = [
        `${postcode} is in ${where}.`,
        `Sector ${parts.sector}, district ${parts.district}. Location ${latitude}, ${longitude}.`,
        `More: ${links.findThatPostcode}`,
        "",
        ...postcodeProvenance.attribution,
      ].join("\n");

      const structured = {
        status: "found" as const,
        postcode,
        ...parts,
        ...(ward ? { ward: toOut(ward) } : { wardCode: record.ward }),
        location: { latitude, longitude },
        links,
        ...postcodeProvenance,
      };
      if (!ward) return { content: [{ type: "text", text }], structuredContent: structured };

      const markup = renderNeighbourMap({
        title: postcode,
        subtitle: `${ward.name}, ${ward.ladName} · wards ${postcodeProvenance.vintage.wards}, postcodes ${postcodeProvenance.vintage.postcodes}`,
        focus: { name: ward.name, outline: index.outline(ward.code).geometry },
        neighbours: ward.neighbours.map((code) => ({ name: index.get(code)!.name, outline: index.outline(code).geometry })),
        marker: { label: postcode, position: toBng(latitude, longitude) },
        attribution: postcodeProvenance.attribution,
      });
      return {
        content: [
          { type: "text", text },
          { type: "image", data: Buffer.from(rasterise(markup)).toString("base64"), mimeType: "image/png" },
        ],
        structuredContent: structured,
      };
    },
  );

  return server;
}
