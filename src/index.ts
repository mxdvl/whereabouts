#!/usr/bin/env node
// Temporal ships unflagged from Node 26. Check before loading anything that uses it.
if (typeof Temporal === "undefined") {
  console.error(`@mxdvl/whereabouts needs Node.js 26 or newer (it uses Temporal). This is ${process.version}.`);
  process.exit(1);
}

const { StdioServerTransport } = await import("@modelcontextprotocol/sdk/server/stdio.js");
const { createServer } = await import("./server.ts");
const { loadOutlines, loadPostal, loadWards, openPostcodes } = await import("./node.ts");
const postal = loadPostal();
const postalOf = () => (postal === undefined ? {} : { postal });
const { toPng } = await import("./png.ts");

await createServer({ wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines(), ...postalOf(), rasterise: toPng, ...(process.env['WHEREABOUTS_BASE_URL'] === undefined ? {} : { baseUrl: process.env['WHEREABOUTS_BASE_URL'] }) }).connect(new StdioServerTransport());
