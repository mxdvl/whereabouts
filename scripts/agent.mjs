#!/usr/bin/env node
// Background agents: start a pi agent detached, return at once, check on it later.
//   mise run agent -- <agent> "<task>" [--cwd <dir>]     start (returns an id immediately)
//   mise run agents                                      list jobs with state, turns, tokens and cost
//   mise run agents -- show <id>                         print a job's final answer and usage
//   mise run agents -- stop <id>                         stop a job (and everything it started)
// Unlike the `subagent` tool this never blocks the session, and a new message cannot cancel it.
// Agents are the markdown files in ~/.pi/agent/agents (tools, model and system prompt come from there).
//
// Limits: at most AGENT_MAX agents run at once (default 2; the rest wait as "queued"), because several
// at once plus the main session can exceed the account's rate limit (HTTP 429). A job that hits a rate
// limit or loses its network connection (a sleeping laptop does that) backs off and RESUMES (up to 6
// attempts) instead of dying, and macOS is kept awake while agents run (caffeinate).
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(tmpdir(), "whereabouts-agents");
const MAX_CONCURRENT = Number(process.env.AGENT_MAX ?? 2);
const MAX_ATTEMPTS = 6;
const RESUME = "RESUME: an earlier attempt of this task was interrupted (rate limit). Inspect `git log`, `git status` and any report files you were asked to write, then continue where it stopped. Do not redo finished work.\n\n";

const read = (path) => readFileSync(path, "utf8");
const readJson = (path, fallback) => { try { return JSON.parse(read(path)); } catch { return fallback; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const age = (iso) => { const s = Math.round((Date.now() - Date.parse(iso)) / 1000); return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };
const tokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
export const isRetryable = (text) => /\b429\b|rate.?limit|overloaded|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|socket hang up|fetch failed|\bterminated\b|(?:HTTP|status)[ :]+5\d\d/i.test(text);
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
  const state = exit !== undefined ? (exit === "0" ? "done" : `failed(${exit})`) : !alive(meta.runnerPid) ? "lost" : existsSync(join(dir, "running")) ? "running" : "queued";
  return { ...meta, state, dir, usage: { ...NO_USAGE, ...readJson(join(dir, "usage.json"), {}) } };
}

const activeCount = () => (existsSync(ROOT) ? readdirSync(ROOT).filter((d) => ["running"].includes(status(join(ROOT, d)).state)).length : 0);
const usageLine = (u) => `${u.turns} turns, ${tokens(u.input)} in / ${tokens(u.output)} out${u.cacheRead ? `, ${tokens(u.cacheRead)} cached` : ""}, ${dollars(u.cost)}${u.attempts > 1 ? `, ${u.attempts} attempts` : ""}`;

/** One pi run. Streams JSON events, accumulates usage, returns the outcome. */
function attempt(dir, meta, agent, task, usage) {
  return new Promise((resolve) => {
    const args = ["--mode", "json", "-p", "--no-session"];
    if (agent.model) args.push("--model", agent.model);
    if (agent.tools) args.push("--tools", agent.tools);
    if (agent.prompt) { writeFileSync(join(dir, "prompt.md"), agent.prompt); args.push("--append-system-prompt", join(dir, "prompt.md")); }
    args.push(`Task: ${task}`);
    const err = openSync(join(dir, "err.log"), "a");
    // caffeinate -is: no idle sleep, and no system sleep on AC power, for as long as pi runs (macOS).
    const [command, ...commandArgs] = process.platform === "darwin" ? ["caffeinate", "-is", "pi", ...args] : ["pi", ...args];
    const child = spawn(command, commandArgs, { cwd: meta.cwd, stdio: ["ignore", "pipe", err] });
    let buffer = "", text = "", errorMessage = "";
    const onLine = (line) => {
      if (!line.trim()) return;
      appendFileSync(join(dir, "events.jsonl"), line + "\n");
      let event; try { event = JSON.parse(line); } catch { return; }
      if (event.type === "auto_retry_end" && event.success === false) errorMessage = event.finalError ?? "retries exhausted";
      const m = event.type === "message_end" ? event.message : undefined;
      if (m?.role !== "assistant") return;
      usage.turns++; usage.input += m.usage?.input ?? 0; usage.output += m.usage?.output ?? 0;
      usage.cacheRead += m.usage?.cacheRead ?? 0; usage.cacheWrite += m.usage?.cacheWrite ?? 0; usage.cost += m.usage?.cost?.total ?? 0;
      usage.model ??= m.model;
      const t = (m.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
      if (t) text = t;
      if (m.stopReason === "error") errorMessage = m.errorMessage ?? "error";
      writeFileSync(join(dir, "usage.json"), JSON.stringify(usage));
    };
    child.stdout.on("data", (chunk) => { buffer += chunk; const lines = buffer.split("\n"); buffer = lines.pop() ?? ""; lines.forEach(onLine); });
    child.on("error", (e) => resolve({ code: 127, text, errorMessage: String(e) }));
    child.on("close", (code) => { onLine(buffer); resolve({ code: code ?? 1, text, errorMessage }); });
  });
}

async function run(id) {
  const dir = join(ROOT, id);
  const meta = readJson(join(dir, "meta.json"));
  const agent = loadAgent(meta.agent);
  const task = read(join(dir, "task.txt"));
  while (activeCount() >= MAX_CONCURRENT) await sleep(5000 + Math.random() * 3000); // queued
  writeFileSync(join(dir, "running"), String(Date.now()));
  const usage = { ...NO_USAGE, ...readJson(join(dir, "usage.json"), {}) };
  let code = 1;
  for (let n = 1; n <= MAX_ATTEMPTS; n++) {
    usage.attempts = n;
    const result = await attempt(dir, meta, agent, n === 1 ? task : RESUME + task, usage);
    writeFileSync(join(dir, "out.md"), result.text);
    const failed = result.code !== 0 || result.errorMessage;
    if (!failed) { code = 0; break; }
    const stderr = existsSync(join(dir, "err.log")) ? read(join(dir, "err.log")).slice(-2000) : "";
    code = result.code || 1;
    if (!isRetryable(`${result.errorMessage}\n${stderr}`) || n === MAX_ATTEMPTS) break;
    await sleep(Math.min(30_000 * 2 ** (n - 1), 600_000)); // 30s, 1, 2, 4, 8, 10 minutes
  }
  writeFileSync(join(dir, "usage.json"), JSON.stringify(usage));
  writeFileSync(join(dir, "exit"), String(code));
}

const [command, ...rest] = process.argv.slice(2);
if (import.meta.url !== `file://${process.argv[1]}`) {
  // imported for testing: export only
} else if (command === "run") {
  await run(rest[0]);
} else if (command === "start") {
  const [agent, task, ...flags] = rest;
  if (!agent || !task) { console.error('Usage: mise run agent -- <agent> "<task>" [--cwd <dir>]'); process.exit(2); }
  loadAgent(agent); // fail early on a typo
  const cwd = flags[flags.indexOf("--cwd") + 1] ?? process.cwd();
  const id = `${agent}-${Date.now().toString(36)}`;
  const dir = join(ROOT, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "task.txt"), task);
  const runner = spawn(process.execPath, [fileURLToPath(import.meta.url), "run", id], { detached: true, stdio: "ignore" });
  writeFileSync(join(dir, "meta.json"), JSON.stringify({ id, agent, cwd, task: task.slice(0, 160), startedAt: new Date().toISOString(), runnerPid: runner.pid }));
  runner.unref();
  console.log(`started ${id} (pid ${runner.pid}) in ${cwd}; ${activeCount() >= MAX_CONCURRENT ? "queued behind other agents" : "starting"}\ncheck:  mise run agents\nresult: mise run agents -- show ${id}`);
} else if (command === "show" || command === "stop") {
  const dir = join(ROOT, rest[0] ?? "");
  if (!rest[0] || !existsSync(dir)) { console.error("Unknown job id (see: mise run agents)"); process.exit(2); }
  const job = status(dir);
  if (command === "stop") {
    if (["running", "queued"].includes(job.state)) { try { process.kill(-job.runnerPid, "SIGTERM"); } catch { process.kill(job.runnerPid, "SIGTERM"); } writeFileSync(join(dir, "exit"), "143"); }
    console.log(`${job.id}: stopped`);
  } else {
    console.log(`# ${job.id}: ${job.state}  (${usageLine(job.usage)})\n`);
    console.log((existsSync(join(dir, "out.md")) && read(join(dir, "out.md"))) || "(no output yet)");
    if (job.state.startsWith("failed")) console.log("\n--- stderr:\n" + read(join(dir, "err.log")).slice(-1500));
  }
} else {
  const jobs = existsSync(ROOT) ? readdirSync(ROOT).map((d) => status(join(ROOT, d))).sort((a, b) => b.startedAt.localeCompare(a.startedAt)) : [];
  if (jobs.length === 0) console.log("No background agents yet.");
  for (const job of jobs.slice(0, 15)) console.log(`${job.state.padEnd(10)} ${job.id.padEnd(22)} ${age(job.startedAt).padStart(4)} ago  ${`${tokens(job.usage.input + job.usage.output)} tok ${dollars(job.usage.cost)}`.padEnd(16)} ${job.task.slice(0, 54)}`);
  const total = jobs.reduce((t, j) => ({ tok: t.tok + j.usage.input + j.usage.output, cost: t.cost + j.usage.cost }), { tok: 0, cost: 0 });
  if (jobs.length > 0) console.log(`total: ${tokens(total.tok)} tokens (cache reads not counted), ${dollars(total.cost)} across ${jobs.length} jobs; AGENT_MAX=${MAX_CONCURRENT}`);
}
