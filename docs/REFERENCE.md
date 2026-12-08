# Pages, URLs, links and search

Reference for the site. How it is built is in [ARCHITECTURE.md](ARCHITECTURE.md).

## URLs and JSON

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

Maps are drawn from shared sprites into the pre-built pages (see [ARCHITECTURE.md](ARCHITECTURE.md) sections 3 and 4): the administrative maps name real areas with collision handling; the postal maps are drawn from Output Areas assigned to their majority sector and dissolved into sectors, districts and areas, and only a sector view adds tiny unlabelled, unlinked postcode dots. Those shapes are approximate at the edge (an Output Area is assigned whole to one sector).

Pages are server-rendered with no JavaScript and no external requests. HTML comes from `src/pages.ts`, routing from `src/http.ts`, and both reuse the domain functions in `src/queries.ts`, which the MCP tools also use.
