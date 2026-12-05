#!/usr/bin/env node
// Background agents: start a pi agent detached, return at once, check on it later.
//   mise run agent -- <agent> "<task>" [--cwd <dir>]     start (returns an id immediately)
//   mise run agents                                      list jobs: running / done / failed
//   mise run agents -- show <id>                         print a finished job's final answer
//   mise run agents -- stop <id>                         stop a running job
// Unlike the `subagent` tool, this never blocks the session, and a new message cannot cancel it.
// Agents are the markdown files in ~/.pi/agent/agents (tools, model and system prompt come from there).
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(tmpdir(), "whereabouts-agents");
const read = (path) => readFileSync(path, "utf8");
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const age = (iso) => { const s = Math.round((Date.now() - Date.parse(iso)) / 1000); return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };

function loadAgent(name) {
  const path = join(homedir(), ".pi", "agent", "agents", `${name}.md`);
  if (!existsSync(path)) throw new Error(`No agent "${name}" in ~/.pi/agent/agents`);
  const [, front = "", body = ""] = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(read(path)) ?? [];
  const field = (key) => new RegExp(`^${key}:\\s*(.+)$`, "m").exec(front)?.[1]?.trim();
  return { tools: field("tools")?.replace(/\s+/g, ""), model: field("model"), prompt: body.trim() };
}

function status(dir) {
  const meta = JSON.parse(read(join(dir, "meta.json")));
  const exit = existsSync(join(dir, "exit")) ? read(join(dir, "exit")).trim() : undefined;
  const state = exit === undefined ? (alive(meta.runnerPid) ? "running" : "lost") : exit === "0" ? "done" : `failed(${exit})`;
  return { ...meta, state, dir };
}

const [command, ...rest] = process.argv.slice(2);

if (command === "run") {
  // Internal: the detached runner. Runs pi, records the exit code.
  const dir = join(ROOT, rest[0]);
  const meta = JSON.parse(read(join(dir, "meta.json")));
  const agent = loadAgent(meta.agent);
  const args = ["-p", "--no-session"];
  if (agent.model) args.push("--model", agent.model);
  if (agent.tools) args.push("--tools", agent.tools);
  if (agent.prompt) { writeFileSync(join(dir, "prompt.md"), agent.prompt); args.push("--append-system-prompt", join(dir, "prompt.md")); }
  args.push(`Task: ${read(join(dir, "task.txt"))}`);
  const child = spawn("pi", args, { cwd: meta.cwd, stdio: ["ignore", openSync(join(dir, "out.md"), "w"), openSync(join(dir, "err.log"), "w")] });
  child.on("close", (code) => writeFileSync(join(dir, "exit"), String(code ?? 1)));
  child.on("error", (error) => { writeFileSync(join(dir, "err.log"), String(error)); writeFileSync(join(dir, "exit"), "127"); });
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
  console.log(`started ${id} (pid ${runner.pid}) in ${cwd}\ncheck:  mise run agents\nresult: mise run agents -- show ${id}`);
} else if (command === "show" || command === "stop") {
  const dir = join(ROOT, rest[0] ?? "");
  if (!rest[0] || !existsSync(dir)) { console.error("Unknown job id (see: mise run agents)"); process.exit(2); }
  const job = status(dir);
  if (command === "stop") { if (job.state === "running") process.kill(job.runnerPid); console.log(`${job.id}: stopped`); }
  else { console.log(`# ${job.id}: ${job.state}\n`); console.log(read(join(dir, "out.md")) || "(no output yet)"); if (job.state.startsWith("failed")) console.log("\n--- stderr:\n" + read(join(dir, "err.log")).slice(-1500)); }
} else {
  const jobs = existsSync(ROOT) ? readdirSync(ROOT).map((d) => status(join(ROOT, d))).sort((a, b) => b.startedAt.localeCompare(a.startedAt)) : [];
  if (jobs.length === 0) console.log("No background agents yet.");
  for (const job of jobs.slice(0, 15)) console.log(`${job.state.padEnd(10)} ${job.id.padEnd(22)} ${age(job.startedAt).padStart(4)} ago  ${job.task.slice(0, 70)}`);
}
