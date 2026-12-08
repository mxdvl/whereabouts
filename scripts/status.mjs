#!/usr/bin/env node
// The command centre: one view of production, PRs and their checks, the roadmap,
// background agents and finished reports.   mise run status
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const sh = (command) => {
  try {
    return execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 40_000 }).trim();
  } catch {
    return "";
  }
};
const SITE = "https://whereabouts.mxdvl.com";
const ROADMAP = 26;
const REPO = sh("gh repo view --json url --jq .url") || "https://github.com/mxdvl/whereabouts";
// The terminal does not make "#23" clickable, so always print full URLs.
const linkIssues = (text) => text.replace(/#(\d+)/g, (_, n) => `${REPO}/issues/${n}`);
const json = (command) => {
  try {
    return JSON.parse(sh(command));
  } catch {
    return undefined;
  }
};
const title = (text) => console.log(`\n== ${text}`);
const mark = (conclusion) => ({ SUCCESS: "ok", FAILURE: "FAIL", NEUTRAL: "ok", SKIPPED: "-", CANCELLED: "cancelled" })[conclusion] ?? (conclusion ? conclusion.toLowerCase() : "running");

title(`Production (${SITE})`);
const head = sh(`curl -s -m 20 -o /dev/null -w '%{http_code} %{content_type}' -H 'accept: text/html' ${SITE}/`);
const html = head.includes("text/html");
const tools = json(
  `curl -s -m 30 -X POST ${SITE}/mcp -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
)?.result?.tools?.map((t) => t.name);
console.log(`  pages: ${html ? "HTML pages live" : "no HTML pages (older Worker)"}  [${head || "unreachable"}]`);
console.log(`  mcp:   ${tools ? `${tools.length} tools: ${tools.join(", ")}` : "NOT RESPONDING"}`);

title("Pull requests");
const prs = json("gh pr list --json number,title,url,headRefName,baseRefName,isDraft,mergeable,statusCheckRollup") ?? [];
if (prs.length === 0) console.log("  none open");
for (const pr of prs.toSorted((a, b) => a.number - b.number)) {
  const checks = (pr.statusCheckRollup ?? []).map((c) => `${(c.name ?? c.context ?? "?").replace(/^Workers Builds: .*/, "Cloudflare build")} ${mark(c.conclusion ?? c.state)}`);
  console.log(`  ${pr.url}`);
  console.log(`      ${pr.isDraft ? "[draft] " : ""}${pr.title.slice(0, 70)}`);
  console.log(`      ${pr.headRefName} -> ${pr.baseRefName} | ${pr.mergeable.toLowerCase()} | ${checks.join(", ") || "no checks yet"}`);
}

title("Roadmap");
const road = json(`gh issue view ${ROADMAP} --json body,url`);
if (road) {
  const items = [...road.body.matchAll(/^- \[( |x)\] (#\d+ .*)$/gm)];
  const next = road.body.split("## Next, in order")[1]?.split("\n## ")[0] ?? "";
  console.log(`  ${items.filter((m) => m[1] === "x").length}/${items.length} done | ${road.url}`);
  const doing = road.body.split("## In progress")[1]?.split("\n## ")[0] ?? "";
  for (const line of doing.split("\n").filter((l) => /^- \[ \] #\d+/.test(l))) console.log(`  doing: ${linkIssues(line.replace(/^- \[ \] /, "")).slice(0, 140)}`);
  for (const line of next
    .split("\n")
    .filter((l) => /^\d+\. \[ \]/.test(l))
    .slice(0, 4))
    console.log(`  next: ${linkIssues(line.replace(/^\d+\. \[ \] /, "")).slice(0, 140)}`);
}

title("Background agents");
console.log(
  sh("node scripts/agent.mjs")
    .split("\n")
    .map((l) => `  ${l}`)
    .join("\n") || "  none",
);

title("Reports ready (/tmp)");
const reports = readdirSync("/tmp")
  .filter((f) => /^enrich.*\.md$/.test(f))
  .map((f) => ({ f, s: statSync(join("/tmp", f)) }));
for (const { f, s } of reports) console.log(`  /tmp/${f}  ${readFileSync(join("/tmp", f), "utf8").split("\n").length} lines, ${Math.round((Date.now() - s.mtimeMs) / 60000)}m old`);
if (reports.length === 0) console.log("  none");

title("Worktrees");
const main = sh("git worktree list --porcelain")
  .split("\n")
  .find((l) => l.startsWith("worktree "))
  ?.slice(9);
for (const l of sh("git worktree list").split("\n")) {
  const dir = l.split(/\s+/)[0];
  const dirty = sh(`git -C ${dir} status --short`).split("\n").filter(Boolean).length;
  console.log(`  ${l.replace(main ?? "", ".")}${dirty ? `  (${dirty} uncommitted)` : ""}`);
}
console.log();
