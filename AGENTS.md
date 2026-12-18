# whereabouts: notes for agents

An MCP server giving consistent, structured answers and maps about UK geography
(England and Wales so far). Read [GLOSSARY.md](GLOSSARY.md) for what each term
means and [NOTICE.md](NOTICE.md) for licensing before changing data or output.

## Commands

Everything goes through mise tasks (`mise tasks`); CI runs the same ones.

```sh
mise run check                 # typecheck + lint + tests (must pass; offline)
mise run ci                    # check + build
mise run site                  # pre-build pages and map sprites into dist/site (about 8 min, offline; run it before dev, preview and deploy)
mise run dev                   # Worker + pre-built site locally on 127.0.0.1:8799
mise run preview               # Worker Preview for this branch (never production)
mise run deploy                # production: only when asked
mise run data -- <step>        # pipeline: wards, topology, postcodes (offline unless --fetch)
```

Use `pnpm` (and `pnpm dlx` rather than `npx`) in anything you write.

## Worktrees

One branch per worktree, so branches never share ignored or generated files
(`worker/postcode-files.ts`, `.wrangler`, `node_modules`) and several dev servers
and subagents can run at once.

- The main checkout (`whereabouts/`) stays on `main` and owns the central `data/cache`.
- Every other branch lives in `../whereabouts-wt/<branch with / as ->`, created with `mise run worktree -- <branch>`.
- Each worktree's `data/cache` is a symlink to the central one. Never delete it, and never run a fetch step more than once: the cache is shared.
- A subagent works in the worktree for its branch (cwd = that directory), never by switching branches in another one.
- Run dev servers on different ports: `PORT=8801 mise run dev`.
- `gh stack` works from any worktree of the stack.

## Code conventions

- Node 26 (native TypeScript, `Temporal`), TS 7 with very strict settings. Imports use `.ts` extensions.
- Top-level `function`s over classes. Immutable data (`readonly`, `.readonly()`).
- Parse, don't validate: zod at every boundary, branded types (`WardCode`, `Postcode`), codecs for dates. Use `Temporal`, not `Date`.
- Naming:
  - **Tool names are `snake_case`** (`find_postcode`). pi exposes tools as `mcp__<server>__<tool>` and rewrites every character other than letters, digits and `_` to `_`, so kebab-case and dots get mangled or collide; snake_case and camelCase survive. The MCP spec restricts characters, not style, and Cloudflare's MCP server uses snake_case for its multi-word tools. Tool names are our API once published: never rename one without keeping the old name as an alias for a release.
  - **Keys inside `structuredContent` and our JSON are `camelCase`** (`ladName`), because JavaScript reads them.
  - **URLs:** lowercase plural nouns (`/postcodes`, `/wards`); postal places are lower case with `-`: `/postal/e9-5` (area, district, sector: the code shape tells the level) and `/postcode/e9-5ln` (a postcode unit has its own prefix, so robots.txt can disallow the 1.6 million Worker-rendered pages).
- UI text: no parentheses around numbers or codes. A list you can count is a numbered list (`<ol>`; the numbering is the count, so headings carry no count); a per-item quantity is plain muted text after an em dash, `B2 — 65 postcodes` (and `1 postcode`, singular for one). Every place or code shown is a link.
- Keep tool output small: short text, structured data and the page URL that draws the map (`Map: <url>`). No images: the Worker has 10 ms of CPU a request and holds no geometry, so pages and maps are pre-built (`mise run site`, `dist/site/`, Workers Static Assets) and the Worker answers only cheap, dynamic things (JSON at `<path>.json`, postcodes, search, MCP). Guard test: `src/worker-budget.test.ts`. See the CPU time of a request in the Workers log (`cpuTimeMs`, observability is on).
- Every output carries its vintage and the attribution from NOTICE.md.

## Hard rules for data and the network

- **Never fetch ONS data unless told to**, and **never refetch** what is in `data/cache/` (about 1 GB, gitignored). Steps are offline by default; `--fetch` only fills what is missing, `--refetch` replaces.
- Never commit anything from `data/cache/`, CSVs, NDJSON or `.partial` files.
- Check `git status` and file sizes before committing. Built data in `data/` is the only large thing allowed in git.
- Tests must not need the network.

## Git

- Small commits, each one a meaningful unit that typechecks and passes tests.
- Work on a branch and open a PR that references its issue. Issues are numbered on GitHub (`gh issue list`).
- Do not publish to npm, deploy, merge or push to `main` unless asked.

## Talking to the user

Write issue and PR references in messages as Markdown links, `[#23](https://github.com/mxdvl/whereabouts/pull/23)`, never a bare `#23`: bare numbers are not clickable in the terminal. Programs that print to a terminal (like `mise run status`) print full URLs. This applies to subagent reports too.

## Command centre

`mise run status` is the one view of where everything stands: production, open PRs and their
CI and Cloudflare checks, the roadmap (issue #26, pinned and evergreen), background agents and
finished reports. Run it at the start of a session, and keep issue #26 current.

## Delegation: how work is split

The main thread is the managed overview: it talks to the user, makes decisions
and summarises. Long investigations and implementation go to subagents so the
main thread stays small.

| Agent | Use for | Notes |
| --- | --- | --- |
| `scout` | Finding code, reading logs, checking facts | Read-only, cheap and fast |
| `planner` | Turning findings into a plan | Read-only |
| `worker` | Implementing one task on one branch | Runs checks, commits |
| `reviewer` | Reviewing a diff before a PR | Read-only bash only |

- Long jobs (more than a minute: research, big implementation) go to a **background agent**: `mise run agent -- <agent> "<task>" [--cwd dir]` returns at once, `mise run agents` lists them, `mise run agents -- show <id>` prints the result. The `subagent` tool blocks the main thread, and a new message cancels it, so use it only for short tasks.
  - `mise run agents` shows state, turns, tokens and cost per job and a total. At most `AGENT_MAX` (default 2) run at once; the rest show as `queued`. This matters: four agents plus the main session at once exceeded the account's rate limit (HTTP 429) and killed three of them. A job that hits a rate limit now backs off (1, 2, 4, 8, 10 minutes) and resumes, up to 6 attempts. `mise run agents -- stop <id>` stops a job and everything it started.
  - **Usage and spending limits are not rate limits.** A rate limit (HTTP 429) or a dropped connection is retried with backoff. A usage or spending limit is not: retrying is pointless for hours. The job stops in state `limit`, the whole queue pauses, and `mise run agents` prints a banner with the reset time when the API gave one. Once it has passed, `mise run agents -- resume --all` restarts the stopped jobs (with a note to inspect `git log` first). While a limit is in force `mise run agent` refuses to start work (`--force` overrides).
  - **Spend:** `mise run agents` always shows today's spend. Set `AGENT_BUDGET_USD` for a ceiling: a warning shows at 80% and nothing new starts once it is reached; running jobs are stopped cleanly and can be resumed tomorrow.
  - The limit detection follows the API's documented wording; no live limit error had been captured when it was written. When one is, add its exact text to `scripts/agent.test.mjs`.
- **Agents never manage agents.** A running agent must not run `mise run agent`, `agents -- stop` or `resume`, and the runner refuses it (exit 4). One agent once "tidied up" by stopping every job, killing the one beside it and itself. Only the human or the main thread starts, stops or resumes jobs; an agent may list (`mise run agents`) and `show`.
- Run subagents in parallel only for read-only work or tasks touching disjoint files. One `worker` at a time per branch.
- A `worker` must run `pnpm exec tsc --noEmit` and `pnpm test` before reporting, and commit in small units.
- A subagent's final message is for the main thread: at most about 25 lines. What changed (files), what was verified (commands and results), what is still open. No pasted logs.
- If something needs a human decision, a login, a deploy or any network fetch of data, stop and report instead of proceeding.
