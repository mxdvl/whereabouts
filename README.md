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

The deployed site also serves people. **Pages and maps are pre-built** (`mise run site`, `pipeline/site.ts`) into `dist/site/` and served as Workers Static Assets, which cost no CPU: every ward, authority, region, nation, postcode area, district and sector, and the two indexes (about 19,100 pages), with the maps drawn from a few shared sprites in `/maps/` (one `<use>` per place, names laid out at build time, no JavaScript). The Worker answers only what is dynamic and cheap: JSON, postcode pages, search, the landing page, fonts and `/mcp`.

**HTML and JSON have separate URLs** (assets cannot negotiate on `Accept`): the page is `/administrative/E05009374`, its data is `/administrative/E05009374.json`, the same object as the MCP tool's `structuredContent` (plus `url` and `json`). `/` is the landing page and `/index.txt` its plain text. There is no content negotiation, no `Vary`, and `Accept` is ignored. Not found is 404 (including a search with no match); bad input is 400 or 404; `/search` redirects with 302 (`/search.json?q=` to the `.json` of the place). A postcode page is built on demand and has no map (individual postcodes are not pre-built); it links to its ward's page. The JSON routes send no CORS headers.

| URL | Shows |
| --- | --- |
| `/` | What this is, a search box, how to connect an MCP client (`/index.txt`: plain text) |
| `/postal/e15-2gw` | A postcode: ward, map, location, links. The code shape tells the level: `/postal/hp` area, `/postal/hp11` district, `/postal/hp11-1` sector, `/postal/hp11-1aa` postcode. Lower case, `-` for the space; no other spelling resolves |
| `/administrative/E05009374` | Ward details, map, neighbouring wards. The GSS code tells the level: `E05` ward, `E06`-`E09` authority, `E12` region, `E92` nation |
| `/administrative` | The nations: England and Wales, then regions, authorities and wards |
| `/postal` | The postcode areas: then districts, sectors and postcodes |
| `/search?q=` | A postcode, a name or a code (`/search.json?q=` for JSON): redirects to the page when one result remains, or lists results by level. `&show=wards` lists every ward of a capped group |
| `/mcp` | The MCP endpoint (streamable HTTP) |

Every page names how it relates to other places, in HTML and in JSON (`links: { parents, contains, neighbours }`, each entry `{ level, code, name, path, url }`, plus `count` and `unit` where it holds something). There is no generic bucket: `parents` is keyed by level (`nation`, `region`, `authority`, `ward`, `area`, `district`, `sector`, only those that apply; a postcode has all of its own), `contains` by plural level of the children (`wards`, `sectors`, `districts`, `postcodes`, ...; arrays), `neighbours` by `wards` or `authorities`. In HTML the parents are the rows of one details table (Nation, Region, Local authority, Ward, Postcode area, Postcode district, Postcode sector, largest first), each value a link to that place's page; there is no breadcrumb, and the header links to `/`. Children and neighbours are listed under headings that say what they are ("Wards in Hackney (21)", "Neighbouring wards (5)"); external services sit together in an "Elsewhere" row. Lists of postcodes are capped at 300 per page (`postcodesTotal` says how many there are). MCP results carry the same page URLs (`url` fields) and `links` shape, built from the Worker's own origin, or from `WHEREABOUTS_BASE_URL` (default `https://whereabouts.mxdvl.com`) for the stdio server. `src/places.ts` is the single source of these links; `src/links.test.ts` crawls them.

### How search works

`/search?q=` looks at every level at once (`src/search.ts`).

- **Codes.** A query with a digit is postcode-shaped (`E9`, `BN1`, `e95`, `E9 5`): it matches the postcodes, sectors, districts and areas that exist, exactly or as a prefix, plus GSS codes. One or two letters (`BN`) also match postcode areas.
- **Names.** Wards, authorities, regions and nations match in three tiers, all listed: the exact name, the start of a word, inside a word. `bn` lists the area BN, then the ward Shobnall, whose name merely contains it. Within a group: tier, then alphabetical.
- **Descendants are hidden.** A result inside another result of the same list is dropped, because following the shown one reaches it. Postcodes: area > district > sector > postcode. Administrative: nation > region > authority > ward. Never across the two, never siblings: `BN` is the area and Shobnall, `BN1` the district and its sibling districts, `Hackney` the authority and not its wards, `BN11` both the district BN11 and the sector BN1 1.
- **One result left redirects (302)** to its page; otherwise the results are listed by level, 25 per group. A capped group says "Showing the first 25 of 140 wards." and links to `&show=wards`, which lists up to 1,000. JSON groups carry `total`, `shown` and `showAllPath`.

### Maps

Place pages use a native HTML `<details>` ladder, with no client JavaScript. The administrative slice is nation → region → authority → ward; the postal slice is area → district → sector → postcode. The first level is open. Deeper levels open only where the tree has at most 25 nodes or the preceding level has one child. A ward and authority additionally show a nested **Related postcodes** tree; postal pages and postcode units show **Related administrative areas**. The subject is the page title and is never repeated in a section heading. Sector labels end in `··`, meaning any postcode unit suffix. Very long postcode levels remain capped and link to their narrower sector page.

Administrative maps name real areas with collision handling. Postal maps are drawn from OA21-derived outlines (no marker pills, no interim dots): each Output Area is assigned to its majority sector, and OAs are dissolved into sectors, sectors into districts and districts into areas; only a sector view adds tiny unlabelled, unlinked postcode dots. They live in one tiered shared-arc TopoJSON, `data/postal.topo.json` (about 7 MB, packed as `data/postal.head.txt` and `data/postal.arcs.bin`), built offline by `mise run data -- postal` from the cached Output Areas and NSPL: `sectors`, `districts`, `areas` and the `land` (the union of the Output Areas) over the same arcs, so a district outline is the outer edge of its sectors and meets the land edge exactly. Each postal map draws all its levels and the land at one tier (area, district and sector maps: `src/postal-map.ts`).

Wards, authorities, regions and nations live in one TopoJSON, `data/england-wales.topo.json` (about 10 MB, 2 MB with Brotli), built offline by `mise run data -- topology` from the cached wards and the postcode manifest. Every level is made of the same arcs, so their edges coincide exactly, and every level has the same precision (7 m grid). Each point is tagged with the coarsest map tier that needs it (nations, regions, authorities, wards; `src/tiers.ts`), so a nation map decodes a few thousand points rather than the 900,000 of the wards. The tier-and-dissolve logic is generic (`pipeline/tiered-topology.ts`) and the postal topology reuses it.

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

## Versioning and releases

The package version covers both the code and the data shipped with it. For each user-facing
change, run `pnpm exec changeset` and commit the resulting file with the PR. Write the note for
users; Changesets collects these notes into `CHANGELOG.md`. Documentation-only and internal
changes that do not affect users need no changeset.

Use semantic versioning: breaking tool or output-shape changes are major, backwards-compatible
features are minor, and fixes are patch. A data refresh is **minor** because answers can change;
state the old and new vintage for each changed dataset in its changeset (for example, NSPL
2026-08 to 2026-11). If a refresh also breaks the API, use major. NSPL is published quarterly
and ward boundaries change mostly in May. Data vintages remain in responses independently of
the package version; see [GLOSSARY.md](GLOSSARY.md#vintage).

On pushes to `main`, the release workflow opens or updates a Version Packages PR that bumps
the package version and generates the changelog. Enable **Allow GitHub Actions to create and
approve pull requests** in repository Actions settings. Review and merge that PR when ready;
PRs opened with `GITHUB_TOKEN` do not trigger the usual PR checks, so run `mise run ci` on
the release PR before merging. Merging the Version Packages PR publishes to npm: the same workflow
then runs `changeset publish` (which builds through `prepack`) using npm trusted publishing (OIDC), so
there is no npm token in the repository. One-off setup: publish the first version by hand
(`npm login`, then `npm publish --access public` from a clean checkout of the release commit), then on
npmjs.com open the package's settings, add a trusted publisher (GitHub Actions, repository
`mxdvl/whereabouts`, workflow `release.yml`). From then on merging the Version Packages PR publishes
with provenance. The Worker
deployment is separate and follows the Cloudflare configuration above.
