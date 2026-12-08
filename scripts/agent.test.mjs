import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { classifyError, isRetryable } from "./agent.mjs";

// The limit wording below is the API's DOCUMENTED wording; no live limit error has been captured yet.
// When one is, paste its exact text here.

test("a spending limit is a limit, with the reset time when the message gives one", () => {
  const c = classifyError("400 invalid_request_error: You have reached your specified workspace API usage limits. You will regain access on 2026-12-07 at 00:00 UTC.");
  equal(c.kind, "limit");
  equal(c.until, "2026-12-07T00:00:00.000Z");
});

test("no credit is a limit without a reset time", () => {
  const c = classifyError("Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.");
  equal(c.kind, "limit");
  equal(c.until, undefined);
});

test("a rate limit is transient, not a limit, even though it says 429 and limit", () => {
  equal(classifyError('429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit. Please try again later."}}').kind, "transient");
});

test("network drops and 5xx are transient; ordinary failures are not", () => {
  deepEqual(
    ["terminated: read ECONNRESET", "HTTP 503 upstream", "fetch failed", "overloaded_error"].map((t) => classifyError(t).kind),
    ["transient", "transient", "transient", "transient"],
  );
  equal(classifyError("tests failed on line 503: assertion").kind, "other");
  equal(classifyError("ENOENT: no such file").kind, "other");
  ok(isRetryable("socket hang up"));
});

test("an agent may not start, stop or resume agents, but may still read", () => {
  const run = (command, env) => spawnSync(process.execPath, [new URL("./agent.mjs", import.meta.url).pathname, command, "nothing"], { env: { ...process.env, ...env }, encoding: "utf8" });
  for (const command of ["start", "stop", "resume"]) {
    const refused = run(command, { AGENT_CHILD: "1" });
    equal(refused.status, 4, command);
    ok(/agents may not/.test(refused.stderr), command);
  }
  ok(run("stop", { AGENT_CHILD: "" }).status !== 4, "the main thread is not blocked");
  ok(run("show", { AGENT_CHILD: "1" }).status !== 4, "reading is allowed for agents");
});
