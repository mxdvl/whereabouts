#!/usr/bin/env node
// Requests every link in the external link catalogue for a fixed set of test
// codes and validates each by status or by body, as the link declares.
// USES THE NETWORK (about 30 requests). Not part of `mise run check` or CI.
//   mise run links:check            run it
//   node scripts/check-links.mjs --dry   list the URLs, no requests
import { bodyProblem, externalLinksFor, Place } from "../src/external-links.ts";
import { WardCode } from "../src/codes.ts";
import { formatVintage, NOMIS_WARD_VINTAGE } from "../src/vintage.ts";

const dry = process.argv.includes("--dry");

/** The test codes (issue 33). Hackney Wick is stable; Ince is new in 2026; the others are an authority and a nation. */
const STABLE = "E05009374";
const NEW = "E05015000";
const CASES = [
  { place: { level: "ward", code: STABLE }, note: "stable ward" },
  { place: { level: "authority", code: "E09000012", name: "Hackney" }, note: "London borough" },
  { place: { level: "nation", code: "E92000001" }, note: "nation" },
  { place: { level: "ward", code: NEW }, note: "ward new in 2026" },
];

/** A stand-in for the ward history file: it knows only the two wards above. */
const history = {
  existsIn: (code, vintage) =>
    formatVintage(vintage) === formatVintage(NOMIS_WARD_VINTAGE) ? code === WardCode.parse(STABLE) : undefined,
};

/** Each entry: a link, the code it is for, and whether it is expected to fail (a negative control). */
const jobs = [];
for (const { place, note } of CASES) {
  const parsed = Place.parse(place);
  for (const link of externalLinksFor(parsed, history)) jobs.push({ link, code: parsed.code, note, expectBroken: false });
}
// Negative control: Nomis must answer the new ward with an empty body, which is why we never offer it.
const nomis = externalLinksFor(Place.parse({ level: "ward", code: STABLE }), history).find((l) => l.service === "nomis-data");
jobs.push({
  link: { ...nomis, url: nomis.url.replace(STABLE, NEW), label: `${nomis.label} (control)` },
  code: NEW,
  note: "control: must be empty",
  expectBroken: true,
});

if (dry) {
  for (const { link } of jobs) console.log(link.url);
  console.log(`${jobs.length} links`);
  process.exit(0);
}

const headers = { "user-agent": "whereabouts-link-checker (+https://github.com/mxdvl/whereabouts)", accept: "*/*" };

async function check({ link, code }) {
  // MapIt answers with a redirect to a numeric id; one request is enough and spares its quota.
  const redirect = link.service === "mapit" ? "manual" : "follow";
  const response = await fetch(link.url, { headers, redirect, signal: AbortSignal.timeout(30_000) });
  const status = response.status;
  if (link.validate === "body") {
    const problem = bodyProblem(link.service, code, await response.text());
    if (!response.ok) return { status, problem: `HTTP ${status}` };
    return { status, problem };
  }
  await response.body?.cancel();
  const ok = response.ok || (redirect === "manual" && status >= 300 && status < 400 && response.headers.has("location"));
  return { status, problem: ok ? undefined : `HTTP ${status}` };
}

const results = [];
for (const job of jobs) {
  const outcome = await check(job).catch((error) => ({ status: 0, problem: String(error?.message ?? error) }));
  const worked = outcome.problem === undefined;
  const verdict = job.expectBroken ? (worked ? "UNEXPECTEDLY OK" : "ok (empty, as expected)") : worked ? "ok" : "BROKEN";
  results.push({ ...job, ...outcome, verdict });
  console.log(`${verdict.padEnd(22)} ${String(outcome.status).padEnd(4)} ${job.link.service.padEnd(22)} ${job.code}  ${outcome.problem ?? ""}`);
}

console.log("\n| Code | Service | Validate | HTTP | Result |\n| --- | --- | --- | --- | --- |");
for (const r of results) {
  console.log(`| ${r.code} | ${r.link.service} | ${r.link.validate} | ${r.status} | ${r.verdict}${r.problem && !r.expectBroken ? `: ${r.problem}` : ""} |`);
}
const bad = results.filter((r) => r.verdict === "BROKEN" || r.verdict === "UNEXPECTEDLY OK");
console.log(`\n${results.length} requests, ${bad.length} broken`);
process.exit(bad.length === 0 ? 0 : 1);
