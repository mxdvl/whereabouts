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
| `postcode_area` | A postcode area (`E`), district (`E9`) or sector (`E9 5`) in any case or spacing: counts, wards, local authorities, page URLs for its parent and children, and a PNG map of its postcodes over the wards or authorities they fall in. |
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
| `/nations`, `/nations/E92000001` | Entry to the administrative hierarchy: nation, then `/regions/E12000007` (England only), then `/authorities/E09000012`, then wards. Wales has authorities directly under it |
| `/areas`, `/areas/E`, `/districts/E9`, `/sectors/E9-5` | The postal hierarchy: area, district, sector, postcode. Codes are upper case; the space in a sector is `-`; other spellings redirect (308) |
| `/search?q=` | A postcode, a name or a code: redirects to the page when one result remains, or lists results by level. `&show=wards` lists every ward of a capped group |
| `/mcp` | The MCP endpoint (streamable HTTP) |

Every page names how it relates to other places, in HTML and in JSON (`links: { parents, contains, neighbours }`, each entry `{ level, code, name, path, url }`, plus `count` and `unit` where it holds something). There is no generic bucket: `parents` is keyed by level (`nation`, `region`, `authority`, `ward`, `area`, `district`, `sector`, only those that apply; a postcode has all of its own), `contains` by plural level of the children (`wards`, `sectors`, `districts`, `postcodes`, ...; arrays), `neighbours` by `wards` or `authorities`. In HTML the parents are the rows of one details table (Nation, Region, Local authority, Ward, Postcode area, Postcode district, Postcode sector, largest first), each value a link to that place's page; there is no breadcrumb, and the header links to `/`. Children and neighbours are listed under headings that say what they are ("Wards in Hackney (21)", "Neighbouring wards (5)"); external services sit together in an "Elsewhere" row. Lists of postcodes are capped at 300 per page (`postcodesTotal` says how many there are). MCP results carry the same page URLs (`url` fields) and `links` shape, built from the Worker's own origin, or from `WHEREABOUTS_BASE_URL` (default `https://whereabouts.mxdvl.com`) for the stdio server. `src/places.ts` is the single source of these links; `src/links.test.ts` crawls them.

### How search works

`/search?q=` looks at every level at once (`src/search.ts`).

- **Codes.** A query with a digit is postcode-shaped (`E9`, `BN1`, `e95`, `E9 5`): it matches the postcodes, sectors, districts and areas that exist, exactly or as a prefix, plus GSS codes. One or two letters (`BN`) also match postcode areas.
- **Names.** Wards, authorities, regions and nations match in three tiers, all listed: the exact name, the start of a word, inside a word. `bn` lists the area BN, then the ward Shobnall, whose name merely contains it. Within a group: tier, then alphabetical.
- **Descendants are hidden.** A result inside another result of the same list is dropped, because following the shown one reaches it. Postcodes: area > district > sector > postcode. Administrative: nation > region > authority > ward. Never across the two, never siblings: `BN` is the area and Shobnall, `BN1` the district and its sibling districts, `Hackney` the authority and not its wards, `BN11` both the district BN11 and the sector BN1 1.
- **One result left redirects (302)** to its page; otherwise the results are listed by level, 25 per group. A capped group says "Showing the first 25 of 140 wards." and links to `&show=wards`, which lists up to 1,000. JSON groups carry `total`, `shown` and `showAllPath`.

### Maps

Every place page has one map in one design (IBM Plex, the mxdvl.com palette, light by default for images, following the page theme in HTML). `src/place-maps.ts` decides what each level shows, `src/place-map/` draws it (`identity.ts` says what each marker reads, `kit.ts` places them), `src/render.ts` is the ward map. The numbered list on the page carries the same marker before each item as the map does, so you can go from one to the other by sight.

| Page | Markers | What they say |
| --- | --- | --- |
| Nation | Its regions (England) or local authorities (Wales) | Their position in the list: 1, 2, 3 |
| Region | Its local authorities | Their position |
| Local authority | Its wards | Their position |
| Ward, postcode | The ward and its neighbours, a postcode marked | Unchanged |
| Postcode area | Its districts, over its postcodes | The code after the area: `BN1` is 1, `EC1A` is 1A |
| Postcode district | Its sectors | The last digit: `BN1 1` is 1 |
| Postcode sector | Its wards | Their position |
| `/areas` | Every postcode area | The area's code, `BN`, `EC` |
| `/nations` | England and Wales | 1, 2 |

A marker is a circle for one character and a pill, as high and as wide as its text, for more. Every marker links to its page and is named for assistive technology (`BN1, 1,578 postcodes`). Postcodes are tiny single-ink dots with no label and no link; real boundaries (wards, authorities) are the outlined or shaded layer. Markers that would overlap are nudged to the nearest free place with a thin leader to the true position. The view is the central 97% of the postcodes (`EXTENT_TRIM`, 1.5% at each end) and a note says how many fall outside. Where markers say a code the key is one sentence (`Markers show the part of the code after BN`); where they are positions, a standalone map (the PNG of an MCP tool) carries the numbered key and in a page the list is the key. The decision and how the alternatives were weighed are in [docs/design/maps](docs/design/maps/README.md).

Postcode areas, districts and sectors have no official boundary, so their maps never draw one, and a caption says so. The MCP tools `postcode_area` and `find_place` (when it finds exactly one place) return the same map as a PNG; the JSON never carries SVG.

Authority, region and nation outlines are dissolved from the ward boundaries by `mise run data -- outlines` (offline, from `data/wards.topojson` and the postcode manifest; checked so that wards partition into authorities, authorities into regions and Wales into the nations) into `data/outlines/`, about 0.5 MB, each level simplified to the detail its map needs. They are precomputed because dissolving is cheap but drawing the result at ward detail is not: a nation is about 900,000 points.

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
