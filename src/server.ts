import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { PostcodeLookup } from "./postcode.ts";
import { findWard, lookupPostcode, neighbouringWards, type WardOut, type WardResult } from "./queries.ts";
import type { WardIndex } from "./wards.ts";

const INSTRUCTIONS = `UK geography for England and Wales: electoral wards, which wards border which, and which ward a postcode is in.
Ward names are not unique ("Abbey" is 12 wards): if a name is ambiguous the tools return candidates; call again with authority (the local authority name) or the ward code.
Neighbours are wards whose boundaries share a stretch of edge in ONS boundary data; wards separated by water are not neighbours.
Postcodes are matched to wards from the ONS postcode lookup; use find_postcode for "where is this postcode".
Every result states the boundary vintage and the attribution that must accompany it.`;

const WardShape = z.object({
  code: z.string().describe("ONS GSS ward code, e.g. E05009374"),
  name: z.string(),
  nameCy: z.string().optional().describe("Welsh name, if any"),
  authority: z.string().describe("Local authority district the ward is in"),
  authorityCode: z.string(),
});

const outputSchema = {
  status: z.enum(["found", "ambiguous", "notFound"]),
  ward: WardShape.optional(),
  neighbours: z.array(WardShape).optional().describe("Neighbouring wards, sorted by code"),
  candidates: z.array(WardShape).optional().describe("Matching wards when the query was ambiguous"),
  totalCandidates: z.number().optional(),
  vintage: z.string().describe("Boundary vintage, YYYY-MM"),
  attribution: z.array(z.string()).describe("Statements that must accompany any use of this data"),
};

const describe = (ward: WardOut) => `${ward.name} (${ward.authority}, ${ward.code})`;

/** SVG text to PNG bytes: native resvg on Node, resvg-wasm on Workers. */
export type Rasterise = (svg: string) => Uint8Array;

export type ServerOptions = Readonly<{ wards: WardIndex; postcodes: PostcodeLookup; rasterise: Rasterise }>;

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

export function createServer({ wards: index, postcodes, rasterise }: ServerOptions): McpServer {
  const server = new McpServer({ name: "whereabouts", version: "0.0.1" }, { instructions: INSTRUCTIONS });
  const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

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
      const result = findWard(index, name, authority);
      const text = result.status === "found" ? describe(result.ward) : unresolvedText(name, result);
      return { content: [{ type: "text", text }], structuredContent: result };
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
      const { structured, svg: markup } = neighbouringWards(index, query, authority);
      if (structured.status !== "found") {
        return { content: [{ type: "text", text: unresolvedText(query, structured) }], structuredContent: structured };
      }
      if (markup === undefined) throw new Error("neighbouringWards returned no map for a found ward");
      const { ward, neighbours = [], attribution } = structured;
      const list = neighbours.length === 0
        ? `${describe(ward)} has no neighbouring wards in the boundary data (for example an island).`
        : `${describe(ward)} has ${neighbours.length} neighbouring ${neighbours.length === 1 ? "ward" : "wards"}:\n${neighbours.map((w) => `- ${describe(w)}`).join("\n")}`;
      return {
        content: [
          { type: "text", text: `${list}\n\n${attribution.join("\n")}` },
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
      const { structured, svg } = lookupPostcode(index, postcodes, input);
      if (structured.status === "invalid") {
        const text = `"${input}" is not a valid UK postcode. It looks like E9 5QT or SW1A 1AA.`;
        return { content: [{ type: "text", text }], structuredContent: structured };
      }
      if (structured.status === "notFound") {
        const text = `${structured.postcode} is not a live postcode in England or Wales (Scotland and Northern Ireland are not covered, and the postcode may be terminated or not exist).`;
        return { content: [{ type: "text", text }], structuredContent: structured };
      }

      const { postcode, ward, wardCode, location, links, sector, district, attribution } = structured;
      const where = ward ? `${ward.name} ward, ${ward.authority} (${ward.code})` : `ward ${wardCode}`;
      const text = [
        `${postcode} is in ${where}.`,
        `Sector ${sector}, district ${district}. Location ${location.latitude}, ${location.longitude}.`,
        `More: ${links.findThatPostcode}`,
        "",
        ...attribution,
      ].join("\n");
      return {
        content: [{ type: "text", text }, ...(svg === undefined ? [] : [png(rasterise, svg)])],
        structuredContent: structured,
      };
    },
  );

  return server;
}
