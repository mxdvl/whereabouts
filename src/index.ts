#!/usr/bin/env node
// Temporal ships unflagged from Node 26. Check before loading anything that uses it.
if (typeof Temporal === "undefined") {
  console.error(`@mxdvl/whereabouts needs Node.js 26 or newer (it uses Temporal). This is ${process.version}.`);
  process.exit(1);
}

const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { baseUrl } = await import("./base-url.ts");
const { createServer } = await import("./server.ts");
const { loadWards, openPostcodes } = await import("./node.ts");

await createServer({ wards: loadWards(), postcodes: openPostcodes(), baseUrl: baseUrl({ env: process.env }) }).connect(new StdioServerTransport());
