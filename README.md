# @mxdvl/whereabouts

An [MCP](https://modelcontextprotocol.io) server that answers questions about UK geography with
consistent, structured results and maps in one visual style.

Covers **England and Wales**: electoral wards, their neighbours, and which ward a postcode is in.
_"Which wards neighbour Hackney Wick?"_ · _"Where is E15 2GW?"_

## Use

Needs **Node.js 26 or newer** (it uses `Temporal`). Add it to your MCP client:

```json
{
  "mcpServers": {
    "whereabouts": { "command": "npx", "args": ["-y", "@mxdvl/whereabouts"] }
  }
}
```

## Tools

| Tool | Does |
| --- | --- |
| `find_postcode` | Where is this postcode? Ward, local authority, sector, location, links to findthatpostcode and OpenStreetMap, and a map with the postcode marked. |
| `find_ward` | Look up wards by name (English or Welsh) or code, optionally narrowed by `authority`. |
| `neighbouring_wards` | The wards that border a ward, with a PNG map. `svg: true` also returns the SVG. |

Ward names are not unique (there are 12 called "Abbey"). An ambiguous name returns the candidates;
call again with `authority` (a local authority name) or the ward code.

Every result carries `vintage` (the boundary date) and the `attribution` that must accompany it.
Neighbours are wards whose boundaries share an edge in the ONS data, so wards separated by water
are not neighbours.

Maps are rendered with your system fonts, so text may look slightly different between machines.

## Web pages and JSON

The deployed Worker also serves people. One rule everywhere: a URL returns HTML only when the request's `Accept` names `text/html` and ranks it at least as high as JSON. Anything else (no `Accept`, `*/*`, `text/*`, `application/json`) gets JSON, the same object as the MCP tool's `structuredContent`; only `/` answers those with plain text. Responses carry `Vary: Accept`. Not found is always 404 (including a search with no match); bad input is 400 or 404. Non-canonical URLs (lower-case codes, `E152GW`, trailing slashes) redirect with 308; `/search` redirects with 302. The JSON routes send no CORS headers.

| URL | Shows |
| --- | --- |
| `/` | What this is, a search box, how to connect an MCP client (plain text for non-browsers) |
| `/postcodes/E15-2GW` | Ward, map, location, links. `E152GW`, `e15 2gw` redirect (308) here |
| `/wards/E05009374` | Ward details, map, neighbouring wards |
| `/search?q=` | A postcode or ward name: redirects to the page, or lists candidates |
| `/mcp` | The MCP endpoint (streamable HTTP) |

Pages are server-rendered with no JavaScript and no external requests. HTML comes from `src/pages.ts`, routing from `src/http.ts`, and both reuse the domain functions in `src/queries.ts`, which the MCP tools also use.

## Data and licence

Built data lives in [`data/`](data) and is produced by the pipeline in [`pipeline/`](pipeline) from
ONS open data: ward boundaries (`WD_DEC_2026_UK_BFC`) and the August 2026 National Statistics
Postcode Lookup. Everything ships inside the package, about 10 MB: the postcode data is one brotli
file per postcode area, read on first use. Code is MIT; data is under the Open Government
Licence v3.0. See [NOTICE.md](NOTICE.md) for attribution and [GLOSSARY.md](GLOSSARY.md) for what each
term means. Which ward codes exist in which vintage is in [`data/geography/ward-history.json`](data/geography/ward-history.json)
(0.24 MB; not yet part of the package, see [GLOSSARY.md](GLOSSARY.md) "Geography over time").

## Development

Everything runs through [mise](https://mise.jdx.dev) tasks, locally and in CI (`mise tasks` lists them):

```sh
mise install            # Node 26 and pnpm, pinned
mise run check          # typecheck, lint, tests (offline: the network is blocked in tests)
mise run dev            # the Worker locally on http://127.0.0.1:8799
mise run worktree -- feat/x  # a worktree for a branch, sharing the data cache
mise run preview        # a Worker Preview for this branch (never production); prints its URL
mise run deploy         # production, after checks and a confirmation
mise run data -- wards  # pipeline steps; offline unless --fetch or --refetch
```

Cloudflare Workers Builds is connected to the repository: pushes to `main` deploy to production, and
other branches get a Preview URL (with a pull request comment). `mise run preview` makes one by hand.
