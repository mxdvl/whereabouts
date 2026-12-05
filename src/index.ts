#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "whereabouts", version: "0.0.0" });

server.registerTool(
  "neighbouring_wards",
  {
    description: "List the wards neighbouring a given ward (not yet implemented).",
    inputSchema: { ward: z.string().describe("Ward name, e.g. 'Hackney Wick'") },
  },
  async ({ ward }) => ({
    content: [{ type: "text", text: `TODO: neighbours of ${ward}` }],
  }),
);

await server.connect(new StdioServerTransport());
