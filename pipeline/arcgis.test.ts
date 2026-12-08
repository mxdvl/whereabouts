import { deepEqual as assertEquals, rejects } from "node:assert/strict";
import { mock, test } from "node:test";
import { queryFeatures } from "./arcgis.ts";

const square = (n: number) => ({
  type: "Feature",
  properties: { code: `E${n}` },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    ],
  },
});

/** A fake ArcGIS layer with `total` features, which can claim a wrong count. */
function fakeServer(total: number, claimed = total) {
  return mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const json = (body: unknown) => Response.json(body);
    if (!url.pathname.endsWith("/query")) {
      return json({
        maxRecordCount: 2,
        fields: [
          { name: "FID", type: "esriFieldTypeOID" },
          { name: "x", type: "esriFieldTypeString" },
        ],
      });
    }
    if (url.searchParams.get("returnCountOnly")) return json({ count: claimed });
    const offset = Number(url.searchParams.get("resultOffset"));
    const size = Number(url.searchParams.get("resultRecordCount"));
    const features = Array.from({ length: Math.max(0, Math.min(size, total - offset)) }, (_, i) => square(offset + i));
    return json({ type: "FeatureCollection", features });
  });
}

test("queryFeatures pages in order and asks for BNG", async (t) => {
  const fetch = fakeServer(5);
  const features = await Array.fromAsync(queryFeatures("https://example.test/FeatureServer/0"));
  assertEquals(
    features.map((f) => f.properties["code"]),
    ["E0", "E1", "E2", "E3", "E4"],
  );

  const pages = fetch.mock.calls.map((call) => new URL(String(call.arguments[0]))).filter((url) => url.searchParams.get("f") === "geojson");
  assertEquals(pages.length, 3);
  assertEquals(pages[0]?.searchParams.get("outSR"), "27700");
  assertEquals(pages[0]?.searchParams.get("orderByFields"), "FID");
  t.after(() => fetch.mock.restore());
});

test("queryFeatures refuses a truncated download", async (t) => {
  const fetch = fakeServer(5, 6);
  await rejects(Array.fromAsync(queryFeatures("https://example.test/FeatureServer/0")), /Expected 6 features .* received 5/);
  t.after(() => fetch.mock.restore());
});
