# Runbook

How to do things. For how it works and why see [ARCHITECTURE.md](ARCHITECTURE.md); the numbers quoted here are from
[`src/limits.ts`](../src/limits.ts).

## Setup, tasks and worktrees

```sh
mise install        # Node 26 and pnpm, pinned in mise.toml
mise tasks          # every task, with its description
mise run check      # typecheck, lint, tests: must pass, offline
mise run status     # the command centre: production, PRs and checks, roadmap, agents
```

Everything goes through mise tasks, and CI runs the same ones. Use `pnpm` (and `pnpm dlx`, not `npx`) in anything you write.

One branch per worktree, so branches never share ignored or generated files (`worker/postcode-files.ts`, `.wrangler`,
`node_modules`) and several dev servers can run at once:

- The main checkout (`whereabouts/`) stays on `main` and owns the central `data/cache`.
- Every other branch lives in `../whereabouts-wt/<branch with / as ->`, made by `mise run worktree -- <branch>`. Its
  `data/cache` is a symlink to the central one: never delete it, never run a fetch step twice.
- Dev servers on different ports: `PORT=8801 mise run dev`.

Machine: 16 GB. **One heavy job at a time** (a site build, a data step or a wrangler build). While one runs, do only
`tsc`, `oxlint` and single-file tests.

## Check

`mise run check` is `typecheck` (needs `worker:prepare`, which writes the gitignored `worker/postcode-files.ts` and
`worker/wards-index.txt`), `lint`, `fmt:check` and `test` (about 2 minutes; the network is blocked in tests). `mise run ci`
adds the npm build. **Never merge with a red `check`**: [#53](https://github.com/mxdvl/whereabouts/pull/53) was merged red
once and its follow-up ([#54](https://github.com/mxdvl/whereabouts/pull/54)) fixed a flaky wall-clock assertion.

A test file alone: `node --import ./pipeline/no-network.ts --test src/search.test.ts`.

## Site and dev

```sh
mise run site       # dist/site: sprites and every page (about 8 minutes locally, offline, up to 5 workers)
mise run dev        # the Worker and dist/site on http://127.0.0.1:8799 (PORT=... to change)
SITE_ONLY=/administrative/E05009374,/postal/e15 mise run site   # a few pages into dist/site-partial/, to look at them
```

Run `mise run site` before `dev`, `preview` and `deploy`: the assets directory must exist. `mise run dev` and
`mise run start` set `WHEREABOUTS_BASE_URL` to the local server so links point at it, not production. The Worker itself links
to the origin of each request.

## Data refresh

Never fetch ONS data unless asked, and never refetch what is in `data/cache/`. Steps are offline by default:

```sh
mise run data -- wards --fetch      # fill what is missing, once
mise run data -- topology           # data/england-wales.topo.json, then packs it
mise run data -- postcodes          # data/postcodes/ from the cached NSPL
mise run data -- pack               # the packed .head.txt and .arcs.bin of every topology
mise run data -- <step> --refetch   # replace what exists: only when told to
```

Steps: `wards`, `topology`, `postcodes`, `census`, `ward-history`, `pack`, `oa`, `postal` (`node pipeline/cli.ts` lists them). A data step
needs an 8 GB heap: run nothing else. Never commit anything from `data/cache/`, CSVs, NDJSON or `.partial` files; check
`git status` and file sizes before committing. After a refresh, run `mise run check` (the vintage and the ward-history tests
will say what moved), add a changeset that says the old and new vintage, and `mise run site`.

## Deploy and preview

Cloudflare Workers Builds is connected to the repository: a merge to `main` deploys production
(`whereabouts.mxdvl.com`); other branches get a Preview. The build command is in `wrangler.jsonc`:
`node worker/generate.ts && SITE_WORKERS=2 node --max-old-space-size=4096 pipeline/site.ts`, then upload.

- `mise run preview` makes a Preview by hand for this branch (never production) and prints its URL; it needs `dist/site`.
- `mise run deploy` is production, after `check` and a confirmation. Only when asked.
- **The 20 minute budget.** The site build is about 95% of a deploy: 17 min 47 s of 18 min 22 s in production. Past 20 minutes
  Workers Builds kills the build and the deploy is red. Order of fallbacks ([issue 56](https://github.com/mxdvl/whereabouts/issues/56)):
  profile and speed up the build; skip unchanged pages by content hash; build in GitHub Actions and run `wrangler deploy` with a
  Cloudflare API token (no 20 minute limit); drop sector pages (`SITE_SECTORS=0`, 8,740 files); draw maps client-side.
- The asset limits (20,000 files, 25 MiB a file) fail the build before the upload; headroom warnings start at 19,500 and 20 MiB.
- `wrangler.jsonc` `build` also runs on `wrangler preview`.

## Triage: 1102, 503 and slow pages

Error 1102 ("Worker exceeded resource limits") and 503 are the Workers log's outcomes `exceededCpu` (10 ms on the free
plan) or `exceededMemory`; "Script startup exceeded CPU time limit" at deploy is a startup problem (a big JSON import).
Observability is on in `wrangler.jsonc`.

1. Crawl the site, to see which kinds of URL fail: `scripts/crawl.sh https://whereabouts.mxdvl.com` (or a Preview, or
   `http://127.0.0.1:8799`). It prints `ok/404=<n> bad=<n>` and each bad URL with its status. 200, 302 (a search with one result)
   and 404 (unknown codes, by design) are answers.
2. Open the Workers log (dashboard, Workers, whereabouts, Logs; or `wrangler tail`). Each request has `outcome` and `cpuTimeMs`.
   Filter on `outcome != ok`. Pre-built pages are assets and never appear: a page that does appear reached the Worker, which
   means its asset is missing (check `dist/site` and the file count).
3. By path: `<path>.json`, `/postal/<postcode>`, `/search` and `/mcp` are the Worker's. A cold request pays to parse the ward
   index (about 512 KB, 2 to 3 ms) and, for a postcode, to decompress one area file. 14 to 64 ms was seen on the preview with
   outcome `ok`; if production shows `exceededCpu`, shard the postcode files and shrink the index.
4. Startup failures: look for a JSON import over 500 KB in `worker/index.ts` (`src/worker-budget.test.ts` catches it) and a big
   dependency imported at the top of the Worker.

## Release

Changesets. For each user-facing change run `pnpm exec changeset` and commit the file with the PR; write the note for users.
Semantic versioning: breaking tool or output shapes are major, features minor, fixes patch, a data refresh is minor (state the
old and new vintage). On pushes to `main` the release workflow opens or updates a **Version Packages** PR; review it, run
`mise run ci` on it (PRs opened with `GITHUB_TOKEN` do not trigger checks), and merge. Merging it runs `changeset publish`
(which builds through `prepack`) with npm trusted publishing (OIDC): no npm token is in the repository, and releases are
staged behind that PR. Enable **Allow GitHub Actions to create and approve pull requests** in the repository's Actions settings once. One-off setup: the first version is published by hand, then the trusted publisher
(`mxdvl/whereabouts`, `release.yml`) is added on npmjs.com. The Worker deploy is separate (above).

## Agent runner

`mise run agent -- <agent> "<task>" [--cwd dir]` starts a background pi agent; `mise run agents` lists jobs with state, turns,
tokens, cost and today's spend; `mise run agents -- show <id>` prints a result.

- At most `AGENT_MAX` (default 2) jobs run at once; the rest are `queued`. Four agents plus the main session exceeded the
  account's rate limit (HTTP 429).
- A rate limit or dropped connection backs off (1, 2, 4, 8, 10 minutes, up to 6 attempts) and resumes.
- A usage or spending limit does not retry: the job stops in state `limit`, the queue pauses and `mise run agents` prints
  the reset time when the API gave one. After it, `mise run agents -- resume --all`; `--force` overrides the pause.
- `AGENT_BUDGET_USD` sets a daily ceiling: a warning at 80%, nothing new at 100%, running jobs stopped cleanly.
- **Agents never manage agents**: only a human or the main thread starts, stops or resumes jobs; an agent may list and `show`.
- A subagent's report is at most about 25 lines: what changed, what was verified, what is open.

## Limits and where they live

| Limit | Value | Defined in | Repeated in |
| --- | --- | --- | --- |
| Worker CPU | 10 ms | `src/limits.ts` | ARCHITECTURE.md |
| Asset files and size | 20,000; 25 MiB | `src/limits.ts` | `pipeline/site.ts` (fails), `pipeline/site.test.ts` |
| Build time | 20 min | `src/limits.ts` (Cloudflare's) | this file |
| `SITE_WORKERS` on Workers Builds | 2 | `wrangler.jsonc` `build` | `src/limits.ts` (a test compares) |
| Site process heap | 4096 MB | `mise.toml` `site`, `wrangler.jsonc` | `src/limits.ts` (a test compares) |
| Site worker heap and memory | 2048 MB; 3 GiB | `src/limits.ts` | `pipeline/site-build.ts` |
| Ward index | 600,000 bytes | `src/limits.ts` | `src/worker-budget.test.ts` |
| Data heap | 8 GB | `package.json` `data` | this file |
| Agent runner | `AGENT_MAX`, `AGENT_BUDGET_USD` | `scripts/agent.mjs` | AGENTS.md |
