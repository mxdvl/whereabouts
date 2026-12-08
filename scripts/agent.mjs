#!/usr/bin/env node
// Background agents: start a pi agent detached, return at once, check on it later.
//   mise run agent -- <agent> "<task>" [--cwd <dir>]     start (returns an id immediately)
//   mise run agents                                      list jobs with state, turns, tokens and cost
//   mise run agents -- show <id>                         print a job's final answer and usage
//   mise run agents -- stop <id>                         stop a job (and everything it started)
//   mise run agents -- resume <id>|--all [--force]       restart jobs that stopped on a usage limit
// Agents themselves may not start, stop or resume agents (AGENT_CHILD guard below).
// Unlike the `subagent` tool this never blocks the session, and a new message cannot cancel it.
// Agents are the markdown files in ~/.pi/agent/agents (tools, model and system prompt come from there).
//
// Limits: at most AGENT_MAX agents run at once (default 2; the rest wait as "queued"), because several
// at once plus the main session can exceed the account's rate limit (HTTP 429). A job that hits a rate
// limit or loses its network connection (a sleeping laptop does that) backs off and RESUMES (up to 6
// attempts) instead of dying, and macOS is kept awake while agents run (caffeinate).
//
// Usage and spending limits are different: retrying is pointless for hours. A job that hits one stops
// cleanly in the state `limit`, the whole queue pauses, and `mise run agents` shows a banner with the
// reset time when the API gave one. `resume` restarts the stopped jobs once it has passed. Set
// AGENT_BUDGET_USD to stop starting work once today's spend reaches your own ceiling (a warning shows at 80%).
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(tmpdir(), "whereabouts-agents");
const MAX_CONCURRENT = Number(process.env.AGENT_MAX ?? 2);
const MAX_ATTEMPTS = 6;
const EX_LIMIT = 75; // EX_TEMPFAIL: stopped by a usage or spending limit, safe to resume later
const BUDGET = Number(process.env.AGENT_BUDGET_USD ?? 0) || undefined;
const LIMIT_FILE = join(ROOT, "limit.json");
const RESUME =
  "RESUME: an earlier attempt of this task was interrupted (rate limit). Inspect `git log`, `git status` and any report files you were asked to write, then continue where it stopped. Do not redo finished work.\n\n";

const read = (path) => readFileSync(path, "utf8");
const readJson = (path, fallback) => {
  try {
    return JSON.parse(read(path));
  } catch {
    return fallback;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const age = (iso) => {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};
const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
export const isRetryable = (text) =>
  /\b429\b|rate.?limit|overloaded|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|\bterminated\b|(?:HTTP|status)[ :]+5\d\d/i.test(text);
/**
 * What kind of failure is this? Written against the API's DOCUMENTED wording: no real spending-limit
 * error has been captured yet, so when one is, add its exact text to scripts/agent.test.mjs.
 *  - "limit": a usage or spending limit, or no credit. Retrying is pointless for hours.
 *  - "transient": a rate limit, overload or dropped connection. Retry soon.
 *  - "other": anything else.
 */
export function classifyError(text) {
  const t = String(text ?? "");
  const message = t.replace(/\s+/g, " ").trim();
  const limit =
    /reached your (?:specified )?(?:workspace )?(?:api )?usage limits?|usage limit|spend(?:ing)? limit|credit balance is too low|insufficient (?:credit|funds|quota)|exceeded your (?:current )?quota|plans? & billing/i.test(
      t,
    ) && !/rate.?limit/i.test(t);
  if (limit) {
    const regain = /regain access on (\d{4}-\d{2}-\d{2})(?: at (\d{2}:\d{2}))?/i.exec(t);
    return { kind: "limit", until: regain ? new Date(`${regain[1]}T${regain[2] ?? "00:00"}:00Z`).toISOString() : undefined, message: message.slice(0, 300) };
  }
  return { kind: isRetryable(t) ? "transient" : "other", message: message.slice(0, 200) };
}

const dollars = (n) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
const NO_USAGE = { turns: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, attempts: 0 };

function loadAgent(name) {
  const path = join(homedir(), ".pi", "agent", "agents", `${name}.md`);
  if (!existsSync(path)) throw new Error(`No agent "${name}" in ~/.pi/agent/agents`);
  const [, front = "", body = ""] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(read(path)) ?? [];
  const field = (key) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front)?.[1]?.trim();
  return { tools: field("tools")?.replace(/\s+/g, ""), model: field("model"), prompt: body.trim() };
}

function status(dir) {
  const meta = readJson(join(dir, "meta.json"));
  const exit = existsSync(join(dir, "exit")) ? read(join(dir, "exit")).trim() : undefined;
  const state = existsSync(join(dir, "resumed"))
    ? "resumed"
    : exit !== undefined
      ? exit === "0"
        ? "done"
        : exit === String(EX_LIMIT)
          ? "limit"
          : `failed(${exit})`
      : !alive(meta.runnerPid)
        ? "lost"
        : existsSync(join(dir, "running"))
          ? "running"
          : "queued";
  return { ...meta, state, dir, usage: { ...NO_USAGE, ...readJson(join(dir, "usage.json"), {}) } };
}

/** Every job (the root also holds limit.json, which is not a job). */
const allJobs = () =>
  existsSync(ROOT)
    ? readdirSync(ROOT)
        .filter((d) => existsSync(join(ROOT, d, "meta.json")))
        .map((d) => status(join(ROOT, d)))
    : [];
const activeCount = () => allJobs().filter((j) => j.state === "running").length;

const sameDay = (iso) => new Date(iso).toDateString() === new Date().toDateString();
const spentToday = () =>
  allJobs()
    .filter((j) => sameDay(j.startedAt))
    .reduce((total, j) => total + j.usage.cost, 0);
const endOfToday = () => {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.toISOString();
};
const clock = (iso) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const until = (iso) => {
  const m = Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 60000));
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

/** The limit in force, if any. One with an unknown reset time lapses after an hour, so a stale file cannot block work for ever. */
function activeLimit() {
  const limit = readJson(LIMIT_FILE);
  if (!limit) return undefined;
  const end = limit.until ? Date.parse(limit.until) : Date.parse(limit.detectedAt) + 3_600_000;
  return end > Date.now() ? { ...limit, end } : undefined;
}
const setLimit = (limit) => {
  mkdirSync(ROOT, { recursive: true });
  writeFileSync(LIMIT_FILE, JSON.stringify(limit));
};

/** Why no new work should start right now: a usage limit seen earlier, or our own daily budget. */
function blocked() {
  const limit = activeLimit();
  if (limit) return { message: limit.message, until: limit.until };
  if (BUDGET && spentToday() >= BUDGET) return { message: `Daily budget of ${dollars(BUDGET)} reached: ${dollars(spentToday())} spent today.`, until: endOfToday() };
  return undefined;
}
const usageLine = (u) =>
  `${u.turns} turns, ${tokens(u.input)} in / ${tokens(u.output)} out${u.cacheRead ? `, ${tokens(u.cacheRead)} cached` : ""}, ${dollars(u.cost)}${u.attempts > 1 ? `, ${u.attempts} attempts` : ""}`;

/** One pi run. Streams JSON events, accumulates usage, returns the outcome. */
function attempt(dir, meta, agent, task, usage, stopIf) {
  return new Promise((resolve) => {
    const args = ["--mode", "json", "-p", "--no-session"];
    if (agent.model) args.push("--model", agent.model);
    if (agent.tools) args.push("--tools", agent.tools);
    if (agent.prompt) {
      writeFileSync(join(dir, "prompt.md"), agent.prompt);
      args.push("--append-system-prompt", join(dir, "prompt.md"));
    }
    args.push(`Task: ${task}`);
    const err = openSync(join(dir, "err.log"), "a");
    // caffeinate -is: no idle sleep, and no system sleep on AC power, for as long as pi runs (macOS).
    const [command, ...commandArgs] = process.platform === "darwin" ? ["caffeinate", "-is", "pi", ...args] : ["pi", ...args];
    const child = spawn(command, commandArgs, { cwd: meta.cwd, stdio: ["ignore", "pipe", err], detached: true, env: { ...process.env, AGENT_CHILD: "1" } });
    writeFileSync(join(dir, "child.pid"), String(child.pid));
    let buffer = "",
      text = "",
      errorMessage = "",
      stopped = false;
    const onLine = (line) => {
      if (!line.trim()) return;
      appendFileSync(join(dir, "events.jsonl"), line + "\n");
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event.type === "auto_retry_end" && event.success === false) errorMessage = event.finalError ?? "retries exhausted";
      const m = event.type === "message_end" ? event.message : undefined;
      if (m?.role !== "assistant") return;
      usage.turns++;
      usage.input += m.usage?.input ?? 0;
      usage.output += m.usage?.output ?? 0;
      usage.cacheRead += m.usage?.cacheRead ?? 0;
      usage.cacheWrite += m.usage?.cacheWrite ?? 0;
      usage.cost += m.usage?.cost?.total ?? 0;
      usage.model ??= m.model;
      const t = (m.content ?? [])
        .filter((c) => c.type === "text")
        .map((c) => c.text)
        .join("\n");
      if (t) text = t;
      if (m.stopReason === "error") errorMessage = m.errorMessage ?? "error";
      writeFileSync(join(dir, "usage.json"), JSON.stringify(usage));
      if (!stopped && stopIf?.()) {
        stopped = true;
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch {}
      }
    };
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(onLine);
    });
    child.on("error", (e) => resolve({ code: 127, text, errorMessage: String(e), stopped }));
    child.on("close", (code) => {
      onLine(buffer);
      resolve({ code: code ?? 1, text, errorMessage, stopped });
    });
  });
}

/** End a job as stopped by a limit: safe to resume later. */
function finishLimited(dir, usage, why) {
  usage.lastError = why.message;
  writeFileSync(join(dir, "usage.json"), JSON.stringify(usage));
  writeFileSync(join(dir, "limit"), JSON.stringify({ ...why, at: new Date().toISOString() }));
  writeFileSync(join(dir, "exit"), String(EX_LIMIT));
}

async function run(id) {
  const dir = join(ROOT, id);
  const meta = readJson(join(dir, "meta.json"));
  const agent = loadAgent(meta.agent);
  const task = read(join(dir, "task.txt"));
  const usage = { ...NO_USAGE, ...readJson(join(dir, "usage.json"), {}) };
  while (activeCount() >= MAX_CONCURRENT) await sleep(5000 + Math.random() * 3000); // queued
  const before = blocked();
  if (before) return finishLimited(dir, usage, before);
  writeFileSync(join(dir, "running"), String(Date.now()));
  let code = 1;
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    usage.attempts = n;
    const result = await attempt(dir, meta, agent, n === 1 ? task : RESUME + task, usage, () => Boolean(BUDGET && spentToday() >= BUDGET));
    writeFileSync(join(dir, "out.md"), result.text);
    if (result.stopped) return finishLimited(dir, usage, blocked() ?? { message: "Daily budget reached.", until: endOfToday() });
    const failed = result.code !== 0 || result.errorMessage;
    if (!failed) {
      code = 0;
      break;
    }
    const stderr = existsSync(join(dir, "err.log")) ? read(join(dir, "err.log")).slice(-2000) : "";
    const error = classifyError(`${result.errorMessage}\n${stderr}`);
    usage.lastError = error.message;
    if (error.kind === "limit") {
      setLimit({ message: error.message, until: error.until, detectedAt: new Date().toISOString(), job: id });
      return finishLimited(dir, usage, error);
    }
    code = result.code || 1;
    if (error.kind !== "transient" || n === MAX_ATTEMPTS) break;
    await sleep(Math.min(30_000 * 2 ** (n - 1), 600_000)); // 30s, 1, 2, 4, 8, 10 minutes
  }
  writeFileSync(join(dir, "usage.json"), JSON.stringify(usage));
  writeFileSync(join(dir, "exit"), String(code));
}

/** Start a detached job and return its id. */
function startJob(agent, task, cwd) {
  loadAgent(agent); // fail early on a typo
  const id = `${agent}-${Date.now().toString(36)}`;
  const dir = join(ROOT, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task.txt"), task);
  const runner = spawn(process.execPath, [fileURLToPath(import.meta.url), "run", id], { detached: true, stdio: "ignore" });
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ id, agent, cwd, task: task.slice(0, 160), startedAt: new Date().toISOString(), runnerPid: runner.pid }));
  runner.unref();
  console.log(
    `started ${id} (pid ${runner.pid}) in ${cwd}; ${activeCount() >= MAX_CONCURRENT ? "queued behind other agents" : "starting"}\ncheck:  mise run agents\nresult: mise run agents -- show ${id}`,
  );
  return id;
}

const refuse = (why) => {
  console.error(`Not starting: ${why.message}\n${why.until ? `Resets ${clock(why.until)}, in ${until(why.until)}.` : "Reset time unknown."} Use --force to start anyway.`);
  process.exit(3);
};

const [command, ...rest] = process.argv.slice(2);

// An agent must never manage agents. It shares this repo's shell, and one that "tidied up" by running
// `stop` killed the job beside it and itself. Reading (the list, show) stays allowed.
if (process.env.AGENT_CHILD && ["start", "stop", "resume"].includes(command ?? "")) {
  console.error(`Refused: agents may not ${command} agents (you are an agent). Other jobs are not yours to manage; the human or the main thread does that.`);
  process.exit(4);
}
if (import.meta.url !== `file://${process.argv[1]}`) {
  // imported for testing: export only
} else if (command === "run") {
  await run(rest[0]);
} else if (command === "start") {
  const [agent, task, ...flags] = rest;
  if (!agent || !task) {
    console.error('Usage: mise run agent -- <agent> "<task>" [--cwd <dir>] [--force]');
    process.exit(2);
  }
  const why = blocked();
  if (why && !flags.includes("--force")) refuse(why);
  startJob(agent, task, flags[flags.indexOf("--cwd") + 1] ?? process.cwd());
} else if (command === "resume") {
  const force = rest.includes("--force");
  const why = blocked();
  if (why && !force) refuse(why);
  const jobs = rest[0] === "--all" ? allJobs().filter((j) => j.state === "limit") : allJobs().filter((j) => j.id === rest[0]);
  if (jobs.length === 0) {
    console.log("Nothing to resume (no job stopped by a limit).");
    process.exit(0);
  }
  for (const job of jobs) {
    const id = startJob(job.agent, RESUME + read(join(job.dir, "task.txt")), job.cwd);
    writeFileSync(join(job.dir, "resumed"), id);
  }
} else if (command === "show" || command === "stop") {
  const dir = join(ROOT, rest[0] ?? "");
  if (!rest[0] || !existsSync(join(dir, "meta.json"))) {
    console.error("Unknown job id (see: mise run agents)");
    process.exit(2);
  }
  const job = status(dir);
  if (command === "stop") {
    if (["running", "queued"].includes(job.state)) {
      for (const pid of [Number(existsSync(join(dir, "child.pid")) && read(join(dir, "child.pid"))), job.runnerPid]) {
        if (pid) {
          try {
            process.kill(-pid, "SIGTERM");
          } catch {
            try {
              process.kill(pid, "SIGTERM");
            } catch {}
          }
        }
      }
      writeFileSync(join(dir, "exit"), "143");
    }
    console.log(`${job.id}: stopped`);
  } else {
    console.log(`# ${job.id}: ${job.state}  (${usageLine(job.usage)})\n`);
    if (job.state === "limit") {
      const l = readJson(join(dir, "limit"), {});
      console.log(`Stopped by a limit: ${l.message}\n${l.until ? `Resets ${clock(l.until)}, in ${until(l.until)}.` : "Reset time unknown."} Resume with: mise run agents -- resume ${job.id}\n`);
    }
    console.log((existsSync(join(dir, "out.md")) && read(join(dir, "out.md"))) || "(no output yet)");
    if (job.state.startsWith("failed")) console.log("\n--- stderr:\n" + read(join(dir, "err.log")).slice(-1500));
  }
} else {
  const jobs = allJobs().toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  const limit = activeLimit();
  if (limit) {
    console.log(`!! USAGE LIMIT HIT ${clock(limit.detectedAt)}: ${limit.message}`);
    console.log(
      `!! ${limit.until ? `It resets ${clock(limit.until)}, in ${until(limit.until)}.` : "Reset time not given: new work is blocked for about an hour, then retried."} ${jobs.filter((j) => j.state === "limit").length} job(s) stopped; when it has passed: mise run agents -- resume --all`,
    );
  }
  const spent = spentToday();
  const pct = BUDGET ? Math.round((100 * spent) / BUDGET) : undefined;
  console.log(
    `today: ${dollars(spent)}${BUDGET ? ` of the ${dollars(BUDGET)} budget, ${pct}%${pct >= 100 ? ": BUDGET REACHED, no new work starts" : pct >= 80 ? ": close to the budget" : ""}` : "; set AGENT_BUDGET_USD to get a warning and a stop"}`,
  );
  if (jobs.length === 0) console.log("No background agents yet.");
  for (const job of jobs.slice(0, 15)) {
    const note =
      job.state === "limit"
        ? ` (${readJson(join(job.dir, "limit"), {}).until ? `resets ${clock(readJson(join(job.dir, "limit"), {}).until)}` : "reset time unknown"})`
        : job.state.startsWith("failed") && job.usage.lastError
          ? ` (${job.usage.lastError.slice(0, 50)})`
          : "";
    console.log(
      `${job.state.padEnd(10)} ${job.id.padEnd(22)} ${age(job.startedAt).padStart(4)} ago  ${`${tokens(job.usage.input + job.usage.output)} tok ${dollars(job.usage.cost)}`.padEnd(16)} ${job.task.slice(0, 40)}${note}`,
    );
  }
  const total = jobs.reduce((t, j) => ({ tok: t.tok + j.usage.input + j.usage.output, cost: t.cost + j.usage.cost }), { tok: 0, cost: 0 });
  if (jobs.length > 0) console.log(`total: ${tokens(total.tok)} tokens (cache reads not counted), ${dollars(total.cost)} across ${jobs.length} jobs; AGENT_MAX=${MAX_CONCURRENT}`);
}
