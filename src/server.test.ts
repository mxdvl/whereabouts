import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import packageJson from "../package.json" with { type: "json" };
import { createServer } from "./server.ts";
import { loadWards, openPostcodes } from "./node.ts";

async function connect() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ wards: loadWards(), postcodes: openPostcodes() }).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return client;
}

type Block = { type: string; text?: string; mimeType?: string; data?: string };
const call = async (client: Client, name: string, args: Record<string, unknown>) =>
  (await client.callTool({ name, arguments: args })) as { content: Block[]; structuredContent: any; isError?: boolean };

test("tools are listed, read-only, with output schemas", async () => {
  const client = await connect();
  equal(client.getServerVersion()?.version, packageJson.version);
  const { tools } = await client.listTools();
  equal(
    tools
      .map((t) => t.name)
      .toSorted()
      .join(),
    "find_place,find_postcode,find_ward,neighbouring_wards,postcode_area",
  );
  for (const tool of tools) {
    equal(tool.annotations?.readOnlyHint, true);
    ok(tool.outputSchema);
  }
});

test("neighbouring_wards: Hackney Wick gives text, structured data and the page that draws the map; no image", async () => {
  const client = await connect();
  const result = await call(client, "neighbouring_wards", { ward: "Hackney Wick" });
  equal(result.structuredContent.status, "found");
  equal(result.structuredContent.ward.code, "E05009374");
  equal(result.structuredContent.vintage, "2026-12");
  equal(result.structuredContent.neighbours.length, 6);
  const text = result.content[0]?.text ?? "";
  ok(text.includes("Bow East (Tower Hamlets"));
  ok(text.includes("Open Government Licence"));
  ok(text.includes("Map: https://whereabouts.mxdvl.com/administrative/E05009374"), "the page URL carries the map");
  equal(result.content.length, 1, "text only: no PNG, no SVG");
  equal(
    result.content.some((block) => block.type === "image"),
    false,
  );
});

test("no tool returns an image: the Worker holds no geometry and runs no resvg", async () => {
  const client = await connect();
  for (const [name, args] of [
    ["find_postcode", { postcode: "E15 2GW" }],
    ["postcode_area", { code: "E9 5" }],
    ["find_place", { query: "Cardiff" }],
    ["find_place", { query: "E9 5" }],
  ] as const) {
    const result = await call(client, name, args);
    equal(
      result.content.some((block) => block.type !== "text"),
      false,
      `${name} ${JSON.stringify(args)}`,
    );
  }
  const area = await call(client, "postcode_area", { code: "E9 5" });
  ok(area.content[0]?.text?.includes("Map: https://whereabouts.mxdvl.com/postal/e9-5"));
  const { tools } = await client.listTools();
  ok(!tools.some((t) => JSON.stringify(t.inputSchema).includes('"svg"')), "no svg option");
  ok(!tools.some((t) => /\bPNG\b/.test(t.description ?? "")));
});

test("ambiguous names return candidates, not an error", async () => {
  const client = await connect();
  const result = await call(client, "neighbouring_wards", { ward: "Abbey" });
  equal(result.isError, undefined);
  equal(result.structuredContent.status, "ambiguous");
  ok(result.structuredContent.totalCandidates > 5);
  ok(result.content[0]?.text?.includes("authority"));

  const narrowed = await call(client, "neighbouring_wards", { ward: "Abbey", authority: "Barking and Dagenham" });
  equal(narrowed.structuredContent.status, "found");
});

test("unknown wards say so", async () => {
  const client = await connect();
  const result = await call(client, "find_ward", { name: "Narnia" });
  equal(result.structuredContent.status, "notFound");
});

test("find_place: every level, with page URLs", async () => {
  const client = await connect();
  const bn = await call(client, "find_place", { query: "BN" });
  equal(bn.structuredContent.status, "found");
  equal(bn.structuredContent.groups[0].level, "area");
  equal(bn.structuredContent.groups[0].items[0].url, "https://whereabouts.mxdvl.com/postal/bn");
  const none = await call(client, "find_place", { query: "Narnia" });
  equal(none.structuredContent.status, "notFound");
});

test("find_postcode: E15 2GW is in Hackney Wick, with its ward page (the map), links and both vintages", async () => {
  const client = await connect();
  const result = await call(client, "find_postcode", { postcode: "e15 2gw" });
  equal(result.structuredContent.status, "found");
  equal(result.structuredContent.postcode, "E15 2GW");
  equal(result.structuredContent.ward.name, "Hackney Wick");
  equal(result.structuredContent.sector, "E15 2");
  equal(result.structuredContent.location.latitude, 51.54698);
  equal(result.structuredContent.links.findThatPostcode, "https://findthatpostcode.uk/postcodes/E152GW.html");
  equal(result.structuredContent.vintage.postcodes, "2026-08");
  equal(result.structuredContent.vintage.wards, "2026-12");
  ok(result.structuredContent.attribution.some((line: string) => line.includes("Royal Mail")));
  ok(result.content[0]?.text?.includes("Hackney Wick ward, Hackney"));
  ok(result.content[0]?.text?.includes("Map: https://whereabouts.mxdvl.com/administrative/E05009374"));
});

test("find_postcode: invalid, Scottish and unknown postcodes get plain answers", async () => {
  const client = await connect();
  equal((await call(client, "find_postcode", { postcode: "banana" })).structuredContent.status, "invalid");
  const scottish = await call(client, "find_postcode", { postcode: "EH1 1AA" });
  equal(scottish.structuredContent.status, "notFound");
  equal(scottish.isError, undefined);
  ok(scottish.content[0]?.text?.includes("England or Wales"));
});

test("postcode_area: any case or spacing, with page URLs for every place mentioned", async () => {
  const client = await connect();
  for (const code of ["E9 5", "e9-5", "e95"]) {
    const result = await call(client, "postcode_area", { code });
    equal(result.structuredContent.status, "found", code);
    equal(result.structuredContent.code, "E9 5");
    equal(result.structuredContent.url, "https://whereabouts.mxdvl.com/postal/e9-5");
  }
  const district = await call(client, "postcode_area", { code: "e9" });
  equal(district.structuredContent.level, "district");
  ok(district.structuredContent.authorities.some((a: { url: string }) => a.url === "https://whereabouts.mxdvl.com/administrative/E09000012"));
  ok((district.structuredContent.links.contains.postcodes?.length ?? 0) <= 50);
  equal((await call(client, "postcode_area", { code: "nonsense!" })).structuredContent.status, "invalid");
  equal((await call(client, "postcode_area", { code: "ZZ99" })).structuredContent.status, "notFound");
});

test("results carry page URLs; a bare district points to postcode_area", async () => {
  const client = await connect();
  const ward = await call(client, "neighbouring_wards", { ward: "E05009374" });
  equal(ward.structuredContent.ward.url, "https://whereabouts.mxdvl.com/administrative/E05009374");
  ok(ward.structuredContent.neighbours.every((n: { url: string }) => n.url.includes("/administrative/")));
  const found = await call(client, "find_postcode", { postcode: "E15 2GW" });
  equal(found.structuredContent.pages.sector, "https://whereabouts.mxdvl.com/postal/e15-2");
  ok(found.structuredContent.pages.authority.includes("/administrative/E0"));
  const bare = await call(client, "find_postcode", { postcode: "E9" });
  ok(bare.content[0]?.text?.includes("postcode_area"));
});
