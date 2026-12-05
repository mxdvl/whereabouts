import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { WardCode } from "./codes.ts";
import { toPng } from "./png.ts";
import { renderNeighbourMap } from "./render.ts";
import type { Ward } from "./ward.ts";
import { loadWards, type WardIndex } from "./wards.ts";

const INSTRUCTIONS = `UK geography for England and Wales: electoral wards and which wards border which.
Ward names are not unique ("Abbey" is 12 wards): if a name is ambiguous the tools return candidates; call again with authority (the local authority name) or the ward code.
Neighbours are wards whose boundaries share a stretch of edge in ONS boundary data; wards separated by water are not neighbours.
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

export function createServer(index: WardIndex = loadWards()): McpServer {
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
          { type: "image", data: Buffer.from(toPng(markup)).toString("base64"), mimeType: "image/png" },
          ...(svg ? [{ type: "text" as const, text: markup }] : []),
        ],
        structuredContent: { status: "found", ward: focus, neighbours, ...provenance },
      };
    },
  );

  return server;
}
