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
| `find_postcode` | Where is this postcode? Ward, local authority, sector, location, links to findthatpostcode and OpenStreetMap, and the URL of its ward's page, which draws the map. |
| `find_place` | Search every level at once by name (English or Welsh), code or part of a postcode: postcodes, sectors, districts, areas, wards, local authorities, regions, nations, with page URLs. |
| `find_ward` | Look up wards by name (English or Welsh) or code, optionally narrowed by `authority`. |
| `postcode_area` | A postcode area (`E`), district (`E9`) or sector (`E9 5`) in any case or spacing: counts, wards, local authorities, page URLs for its parent and children, and its page URL (the map is on the page). |
| `neighbouring_wards` | The wards that border a ward, and the URL of its page, which draws the map. |

Ward names are not unique (there are 12 called "Abbey"). An ambiguous name returns the candidates;
call again with `authority` (a local authority name) or the ward code.

Every result carries `vintage` (the boundary date) and the `attribution` that must accompany it.
Neighbours are wards whose boundaries share an edge in the ONS data, so wards separated by water
are not neighbours.

No tool returns an image: maps are drawn into the pre-built pages (the Worker has 10 ms of CPU per request, so it renders nothing), and a result names the page that has the map (`Map: <url>`).

## Web pages and JSON

The site at <https://whereabouts.mxdvl.com> serves people as well. Every ward, authority, region, nation, postcode area, district and sector has a pre-built page with its map, at `/administrative/<GSS code>` or `/postal/<lowercase code>`; its data is the same path with `.json` on the end (the same object as the MCP tool's `structuredContent`). `/search?q=` finds a place by name (English or Welsh), code or postcode. The URL table, the links shape and how search ranks are in [docs/REFERENCE.md](docs/REFERENCE.md).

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
mise run check          # typecheck, lint, format check, tests (offline: the network is blocked in tests)
mise run site           # pre-build the pages and map sprites into dist/site (about 8 minutes)
mise run dev            # the Worker and that site locally on http://127.0.0.1:8799
mise run preview        # a Worker Preview for this branch (never production); prints its URL
mise run data -- wards  # pipeline steps; offline unless --fetch or --refetch
```

Read before changing anything:

- [AGENTS.md](AGENTS.md): conventions, hard rules for data and the network, how work is split.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): data flow, topology, maps, the Worker, the decisions and why, the budgets.
- [docs/RUNBOOK.md](docs/RUNBOOK.md): setup, data refresh, deploy, triage of 1102 and 503, release, the agent runner.
- [GLOSSARY.md](GLOSSARY.md): what each term means. [NOTICE.md](NOTICE.md): licences.

Cloudflare Workers Builds is connected to the repository: pushes to `main` deploy to production, and other branches get a
Preview URL. Releases use Changesets: run `pnpm exec changeset` for each user-facing change (see the runbook).
