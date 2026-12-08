# Architecture

How whereabouts is put together and why. For doing things (setup, deploy, triage, release) see
[RUNBOOK.md](RUNBOOK.md); for the URLs, the links shape and how search ranks see [REFERENCE.md](REFERENCE.md); for what each term means see [../GLOSSARY.md](../GLOSSARY.md); for licences
[../NOTICE.md](../NOTICE.md). The numbers the project is held to are in [`src/limits.ts`](../src/limits.ts) and
are quoted below from it.

## 1. Purpose and non-goals

Consistent, structured answers and maps about UK geography (England and Wales so far), for people in a browser and
for MCP clients, from one source of truth: ONS open data processed offline into files committed in `data/`.

Not goals: a general GIS, live data, per-request computation. The Worker has 10 ms of CPU a request, so nothing
that needs geometry or layout runs at request time. Everything that does is built ahead of time.

## 2. Data flow

```
ONS (network, once)         pipeline/ (offline, `mise run data -- <step>`)         data/ (committed)
  ward boundaries   --wards-->    data/cache/wards.ndjson ----topology---->  england-wales.topo.json
  NSPL postcodes    --postcodes-> data/cache/nspl.csv ---postcodes--->       postcodes/*.csv.br + manifest.json
  Output Areas      --oa------>   data/cache/output-areas.ndjson --postal-->  postal/*.topo.json  (until issue 55 lands)
  Nomis Census      --census--->  data/cache/census/ ---census--->           indicators/, datasets.json
  ward code lists   --ward-history-> data/cache/ward-history/ -------------> geography/ward-history.json
                                                    pack: *.topo.json ->      *.head.txt + *.arcs.bin

data/ (committed) --pipeline/site.ts--> dist/site (static assets, gitignored, built at deploy)
                  --worker/generate.ts-> worker/wards-index.txt, worker/postcode-files.ts (gitignored)
dist/site + the Worker bundle ---------> Cloudflare: assets answer first; the Worker answers what is left
```

- **Fetch once, never refetch.** `data/cache/` (about 1 GB) is gitignored and shared by all worktrees through a
  symlink. A step is offline unless given `--fetch` (fill what is missing) or `--refetch` (replace).
- **Built data is deterministic and committed**: stable key order, one record per line, so a git diff shows real changes.
- **Three places build things**: your machine (`pipeline/`, rarely), Workers Builds at deploy (`pipeline/site.ts`,
  every deploy: it is `build.command` in `wrangler.jsonc`) and the Worker at runtime (tiny, dynamic things only).

## 3. Topology, tiers and the packed format

One TopoJSON holds wards, authorities, regions and nations over the **same arcs** (`data/england-wales.topo.json`),
so a parent's edge is exactly its children's edges and every level has the same precision (a 7 m grid). Neighbours
are computed from shared arcs before simplification. `pipeline/tiered-topology.ts` is the generic builder:
dissolve the finest level into the others, simplify with Visvalingam weights, tag every point with the coarsest
map tier that needs it (a third coordinate: nation 0, region 1, authority 2, ward untagged = finest), quantise.
`atTier` (`src/tiers.ts`) drops points tagged above a tier, so a nation map decodes a few thousand points, not 880,000.

**Files** are named in one place, `src/data-files.ts` (the pipeline, the loaders, `package.json` `files` and the Worker
module rules are checked against it):

| File | Holds | Read by |
| --- | --- | --- |
| `<base>.topo.json` | the TopoJSON, readable | the pipeline, tests; not shipped to a runtime |
| `<base>.head.txt` | TopoJSON without `arcs` (transform, objects, properties) | `src/node.ts`, the npm package |
| `<base>.arcs.bin` | arcs as LEB128 varints (`src/arcs.ts`) | the same |

The head is `.txt` because wrangler turns a `.json` import into a JS object literal that runs when the Worker
starts, which blew the startup CPU limit. A `.txt` import is a string parsed on first use. The `.topo.json` copies are
committed beside the packed files (about 17 MB in git each time they change): open decision, see "Known limits".

**Parse, don't validate.** `src/topology-schema.ts` has the zod schemas of a topology (head, arcs, objects, the
administrative objects). Data is parsed where it enters (the packed head; the build's result; files that tests read) and
types are inferred, so no `as unknown as` sits around the topojson libraries; `pipeline/geometry.ts` wraps each library
call once. Cost rule: the head parses in about 20 ms, the arcs (880,000 points) in about 260 ms, so arcs are parsed at
build time only. A runtime never parses arcs: `openArcs` indexes the bytes and `decodeGeometry` reads points on demand
(the geography holds about 3 MB, not the 80 MB of parsed arrays).

**Postal topologies** (sectors, districts, areas from Output Areas assigned to their majority sector) are three
separate files today, each simplified on its own, so levels do not share edges. They are being rebuilt as one tiered
topology on `tiered-topology.ts` in issue 55; this document will describe the result.

## 4. Maps, sprites, labels and style

A map is a model (`src/place-map/model.ts`: what is selected, its parent, children, siblings, others, drawn from one
topology at one tier) turned into SVG by `src/place-map/index.ts`.

- **Sprites.** Shapes are drawn once into shared files under `/maps/` (`pipeline/sprites.ts`: one `<path id>` per
  shape, wards and authorities grouped along a Hilbert curve so a page reads its own file and its neighbours').
  A page's map is an inline `<svg>` with one `<use href="/maps/<file>#<id>">` per place inside an `<a>`: a page holds no
  geometry, the browser caches the sprites, there is no JavaScript. A nation map never fetches ward detail (tiers).
- **Standalone mode.** Without `options.sprites` the same renderer writes each shape as its own `<path>`: one
  self-contained SVG for the design gallery (`mise run design:maps`) and tests.
- **Labels** (`src/place-map/names.ts`): names are placed inside their own area, with collision handling, as plain text
  (never stroked), in one of three colours that read on what they sit on. A name lights up with its link.
- **Style** (`src/map-style.ts`, `src/theme.ts`): one colour table as `--map-*` custom properties, hex with an `oklch()`
  upgrade; one class per role (`sel`, `par`, `ch`, `sb`, `ot`). The page defines the variables; a standalone SVG carries
  its own. No tooltips (no `<title>`: the link's `aria-label` names it) and the hover fill is opaque. `src/map-style.test.ts`
  holds these rules as tests.

## 5. The site build and its determinism

`pipeline/site.ts` writes `dist/site/`: the sprites, one `<path>/index.html` for every ward, authority, region, nation,
postcode area, district and sector, two indexes, and `_headers` (the page's security headers for every asset).

- **Parallel and deterministic.** `pipeline/site-build.ts` hands each page to one worker thread by
  `murmur3(path) % workers`; the hash only decides who renders what, so the tree is byte-identical for any number of workers
  (`pipeline/site.test.ts` builds with 1 and 3 and compares). Each page is written as soon as it is rendered.
- **Atomic.** It builds into `dist/site-building/` and swaps in at the end; a stopped build leaves the last site.
  `SITE_ONLY=/path,/path` builds a few pages into `dist/site-partial/`; `SITE_SECTORS=0` leaves sector pages out;
  `SITE_WORKERS=n` sets the thread count (default: one per core less one, 3 GiB each).
- **Limits are checked after the build**: it warns past 19,500 files or 20 MiB a file and fails past 20,000 files or
  25 MiB a file (`siteLimitProblems`), so a deploy does not fail after the upload.

## 6. The Worker

`worker/index.ts` imports the fonts, the ward index (`worker/wards-index.txt`, names, parents, neighbours and a search
index, no coordinates) and the postcode files, and hands them to `createApp` (`worker/app.ts`). Static assets answer
first (`wrangler.jsonc`: `not_found_handling: "none"`, `html_handling: "drop-trailing-slash"`); only a path with no asset
reaches the Worker:

| Path | Answer |
| --- | --- |
| `<path>.json` | the JSON of any page (`src/http.ts`); no content negotiation, `Accept` is ignored |
| `/postal/<postcode>`, `/search`, `/`, `/index.txt` | rendered on demand from names and the postcode files (HTML has no map) |
| `/mcp` | the MCP server, stateless, JSON responses, CORS open |
| `/fonts/IBMPlexSans-*.ttf` | the bundled fonts, immutable |
| anything else | a 404 page in the site's own layout |

Guards (`src/worker-budget.test.ts`, `worker/app.test.ts`): the Worker's import graph holds no geometry, no
topology library and no JSON import over 500 KB; the loaded geography adds under 25 MB of heap; the ward index stays under
600,000 bytes (about 512 KB, 2 to 3 ms to parse). The index size is the budget, not wall time, which is noise on a shared
runner; the real measure is `cpuTimeMs` in the Workers log (see the runbook).

## 7. MCP

Tools (`src/server.ts`; names are `snake_case` and are our API): `find_postcode`, `postcode_area`, `find_place`,
`find_ward`, `neighbouring_wards`. Each returns short text, `structuredContent` (keys `camelCase`) and the page URL
that draws the map (`Map: <url>`); none returns an image. Every output carries its vintage and attribution. URLs are
built from `src/base-url.ts`: the request's origin in the Worker, `WHEREABOUTS_BASE_URL` for stdio, else production.
`find_place` matches English and Welsh names (`src/welsh-names.ts`).

## 8. Decisions log

| Decision | Why | Alternatives rejected |
| --- | --- | --- |
| **Shared arcs and tiers** in one topology | edges coincide, one precision, a coarse map decodes thousands of points not a million | a file per level (three precisions, gaps) |
| **Packed arcs** as bytes | 80 MB of parsed `[dx, dy]` arrays became about 3 MB; no parse at startup | parsed JSON (Error 1102, startup CPU) |
| **Head as `.txt`** | a `.json` import is evaluated at Worker startup | `.head.json` |
| **Pre-built pages and maps as assets** | 10 ms of CPU a request cannot lay out and draw a page; assets are free and unmetered | rendering in the Worker (503 `exceededCpu`); resvg PNGs (17 to 48 ms each) |
| **Sprites with `<use>`** | 38,198 per-page SVGs were 1.3 GB and over the file limit; sprites are a few hundred files and cached | an SVG per page; client-side maps (needs JavaScript, redoes the work each visit) |
| **No JavaScript** on pages | works everywhere, nothing to hydrate; the ladder is `<details>` | a client app |
| **JSON at `<path>.json`** | static assets cannot negotiate on `Accept` | content negotiation in the Worker (every page would reach it) |
| **MCP returns URLs, not images** | the page has the map, the client renders it; no rasteriser in the Worker | PNG in the tool result |
| **Workers Builds runs the site build** | one deploy path from a merge; no token in CI | GitHub Actions plus `wrangler deploy` (the fallback if the 20 minute limit bites) |
| **OIDC and staged npm releases** | no npm token in the repo; a Version Packages PR is reviewed before it publishes | a token; publishing from a laptop |
| **One heavy job at a time** on 16 GB | five site workers plus a data step swap and get killed | parallel agents (see AGENT_MAX) |
| **DuckDB for dissolve**: not adopted | the JS dissolve was fast enough (report on `exp/duckdb-dissolve`) | a native dependency |

## 9. Budgets

From `src/limits.ts`; the tests and the site build import them, `wrangler.jsonc` and `mise.toml` repeat two of them and a
test checks that they agree.

| Budget | Value | Source and reason |
| --- | --- | --- |
| Worker CPU per request | 10 ms | Cloudflare free plan; over it: 1102, `exceededCpu`, 503 |
| Static asset files | 20,000 (warn at 19,500) | Workers Static Assets, free plan |
| One asset file | 25 MiB (warn at 20 MiB) | Workers Static Assets |
| Build time | 20 minutes | Workers Builds; production took 18 min 22 s ([issue 56](https://github.com/mxdvl/whereabouts/issues/56)) |
| `SITE_WORKERS` on Workers Builds | 2 | the build image's memory |
| Memory per site worker | 3 GiB budgeted (heap limit 2048 MB), about 1.5 GB used | each holds the whole geography |
| Site process heap | 4096 MB | `--max-old-space-size` in `mise.toml` and `wrangler.jsonc` |
| Ward index | 600,000 bytes | parsed on a cold isolate's first request |
| Geography heap | 25 MB | was 82 MB with the topology kept parsed |
| Machine | 16 GB, one heavy job at a time | development |

## 10. Known limits

- **Cold CPU of `/search` and postcode pages** was 14 to 64 ms in the preview log (all `ok`); the free plan allows 10.
  Watch `exceededCpu` in production; if it shows, shard the postcode files and shrink the index.
- **The build is at 17 to 18 of 20 minutes** ([issue 56](https://github.com/mxdvl/whereabouts/issues/56)).
- **Postal maps** use separately simplified topologies and have no land and sea colouring (issue 55).
- **The `.topo.json` duplicates** of the packed files are committed; whether packed files or JSON are the source of truth
  is a human decision.
- `src/places.ts` (about 500 lines) mixes links, ladder data and descriptions; a split is pending.
