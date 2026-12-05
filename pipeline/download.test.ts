import { deepEqual as assertEquals, rejects } from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock, test } from "node:test";
import { download, hubCsvUrl } from "./download.ts";

test("hubCsvUrl polls until the export is ready", async (t) => {
  let polls = 0;
  const fetch = mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("FeatureServer")) return Response.json({ serviceItemId: "abc" });
    polls++;
    return Response.json(
      polls < 3
        ? { status: "Pending" }
        : { status: "Completed", resultUrl: "https://example.test/file.csv" },
    );
  });
  t.after(() => fetch.mock.restore());

  const url = await hubCsvUrl("https://example.test/FeatureServer", 0, { pollMs: 1 });
  assertEquals(url, "https://example.test/file.csv");
  assertEquals(polls, 3);
});

test("hubCsvUrl gives up", async (t) => {
  const fetch = mock.method(globalThis, "fetch", async (input: string | URL | Request) =>
    String(input).includes("FeatureServer")
      ? Response.json({ serviceItemId: "abc" })
      : Response.json({ status: "Pending" }),
  );
  t.after(() => fetch.mock.restore());
  await rejects(hubCsvUrl("https://example.test/FeatureServer", 0, { pollMs: 1, attempts: 2 }), /did not complete/);
});

test("download streams to a file and rejects bad statuses", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "whereabouts-"));
  const fetch = mock.method(globalThis, "fetch", async (input: string | URL | Request) =>
    String(input).endsWith("ok") ? new Response("a,b\n1,2\n") : new Response("no", { status: 500 }),
  );
  t.after(() => fetch.mock.restore());

  await download("https://example.test/ok", join(dir, "ok.csv"));
  assertEquals(await readFile(join(dir, "ok.csv"), "utf8"), "a,b\n1,2\n");
  await rejects(download("https://example.test/bad", join(dir, "bad.csv")), /500/);
});
