# Glossary

Every term used in code, data and tool output, defined once. If a word here
is used differently somewhere in the code, that is a bug in the code.

Links go to the official source for a term. Where the glossary states a
figure, the linked source is where it comes from.

Scope today: **England and Wales**. Scotland and Northern Ireland are out of
scope for now (see [Nation](#nation)).

## Places

### Postcode unit
([ONS: postal geography](https://www.ons.gov.uk/methodology/geography/ukgeographies/postalgeography))
A full postcode, e.g. `E9 5QT`. Always one unit per row in the postcode
lookup. Written with a single space before the final three characters.

### Postcode sector
A postcode unit without its last two characters, e.g. `E9 5`. Sectors are
**not** official boundaries: they are a grouping of postcode units. We only
know which postcodes belong to a sector, not where its edge is.

### Postcode district
The part before the space, e.g. `E9`. Like sectors, districts have no official
boundary.

### Postcode area
The leading letters, e.g. `E`. Areas have no official boundary either: Royal Mail
publishes no boundaries for areas, districts or sectors, only the postcodes
themselves. Our shapes for them are therefore derived, never official: see
[postal outline](#postal-outline).

### Output Area (OA)
([ONS: Census 2021 geographies](https://www.ons.gov.uk/methodology/geography/ukgeographies/censusgeographies/census2021geographies))
The lowest level of geography for census statistics (the **OA21** vintage):
40 to 250 households and 100 to 625 usually resident people, with
exceptions such as large prisons. 188,880 in the ONS 2021 boundary layer for
England and Wales. Each OA sits entirely inside one LSOA. For 2021 around
200 OAs were realigned to ward boundaries, so most, but not all, OA edges
coincide with ward edges. OAs were built from postcode units, so **every
postcode unit belongs to exactly one OA**. This is verified in the pipeline,
not assumed.

### LSOA (Lower layer Super Output Area)
A group of OAs, usually four or five: 400 to 1,200 households and 1,000 to
3,000 usually resident people
([ONS](https://www.ons.gov.uk/methodology/geography/ukgeographies/censusgeographies/census2021geographies)).

### MSOA (Middle layer Super Output Area)
A group of LSOAs, usually four or five: 2,000 to 6,000 households and 5,000
to 15,000 usually resident people
([ONS](https://www.ons.gov.uk/methodology/geography/ukgeographies/censusgeographies/census2021geographies)).

### Ward
([ONS: administrative geography](https://www.ons.gov.uk/methodology/geography/ukgeographies/administrativegeography))
An electoral area that elects councillors to a local authority. In some
areas the official name is "electoral division"; we call them all wards.
Each ward belongs to exactly one local authority district. Wards are
redrawn by boundary reviews, mostly taking effect in May, so a ward code
only means something together with its [vintage](#vintage).

### Local authority district (LAD)
([ONS: administrative geography](https://www.ons.gov.uk/methodology/geography/ukgeographies/administrativegeography))
A tier of local government: district councils, unitary authorities,
metropolitan districts and London boroughs. We use "LAD" for all of these,
and keep the kind in the [GSS code](#gss-code) (`E06` unitary, `E07`
non-metropolitan district, `E08` metropolitan district, `E09` London
borough, `W06` Welsh unitary authority).

### Region
One of the nine regions of England (GSS `E12…`), e.g. "London". Wales has
no regions.

### Nation
England or Wales (GSS `E92000001`, `W92000004`). In output where a
"region" is expected, **Wales is reported as its own region-level area**:
its region is the nation. This is a deliberate substitution, so every area
has exactly one parent at the region level.

### Area level
One of `oa`, `ward`, `lad`, `region`, `sector`. Every area has exactly one
level. A level is a *kind* of area; an [area](#area) is one instance.

### Area
One place at one level, identified by `(level, code)`. An area has a
[GSS code](#gss-code), a name, a vintage and a geometry.

### Parent / child
An area's parent is the area one level up that contains it (ward → LAD →
region). Parents come from published lookups, not from geometry.

## Identifiers and time

### GSS code
([ONS: names, codes and lookups](https://www.ons.gov.uk/methodology/geography/geographicalproducts/namescodesandlookups),
which links the GSS Coding and Naming Policy)
The 9-character Government Statistical Service code, e.g. `E05013964`: one
letter for the nation (`E`, `W`, `S`, `N`), two digits for the kind of
geography, six digits for the instance. The only identifier we trust.
Names are **not** unique: dozens of wards are called "Abbey". A name is
only meaningful with its LAD (e.g. "Abbey, Barking and Dagenham").

| Prefix | Kind |
| --- | --- |
| `E00` / `W00` | Output Area |
| `E01` / `W01` | LSOA |
| `E02` / `W02` | MSOA |
| `E05` / `W05` | Ward |
| `E06`–`E09`, `W06` | Local authority district |
| `E12` | Region |
| `E92`, `W92` | Nation |

### Vintage
The date a set of boundaries or codes is valid for, e.g. "May 2026". Two
datasets with different vintages must not be mixed silently. Every output
records the vintage of everything it was built from. The OA vintage is
**2021** (census) and is older than the ward vintage; that is expected.

### Geography over time
([issue 33](https://github.com/mxdvl/whereabouts/issues/33))
Ward codes mostly survive, but the set moves: from December 2022 to December
2026 (England and Wales) **5,364 codes were kept** (5,360 with the same name,
**4 renamed**), **2,301 retired** and **2,232 are new**. Of the retired, **1,072
are *recoded* candidates**: the code is gone, and its name belongs to exactly
one new code (and one retired code), e.g. Cambridge `E05000935` to `E05016331`.
The other 1,229 retired have no unique name match, and **1,028 new codes have
no name match at all** (genuinely new wards). Hackney Wick `E05009374` is
present and unchanged in all nine vintages. `data/geography/ward-history.json`
(built by `mise run data -- ward-history`, 0.24 MB, 36 KB gzipped) holds this:
`stable` lists the codes present in every vintage under one name as ranges
(5,328 codes, no entries), and every other ward has an entry with its names
(left out when it is in the latest vintage and never changed name), first and
last vintage as indexes into `vintages` (left out at the ends), and `class`
written only for `renamed` and `recoded`. `src/ward-history.ts` answers
`existsIn(code, vintage)` (`undefined` for a vintage we hold no list for) and
`inNomis(code)`.

*Nomis and the ward-count conflict.* Nomis's Census 2021 tables use the 2022
wards, but its list (geography type 153 of `NM_2021_1`, queried once) has
**7,638** codes, ONS's `WD_DEC_2022_UK_NC` has **7,665**. Both are right: Nomis
serves City of London (25 wards) and the Isles of Scilly (5) as one code each
(`E09000001`, `E06000053`) and splits `E05014284` (Hunmanby & Sherburn, two rows
in the ONS list, one code) into `E05R14284` and `E05S14284`. So 31 ONS codes are
not served as wards, and **2,263** of the 2026 wards (not 2,232) have no Census
2021 data in Nomis (2,232 are new, plus those 31). The link catalogue follows
the Nomis list: `data/geography/nomis-wards-2022.json` records the 31 exceptions.

*Known gaps* (so nobody trusts this more than it deserves):
- **Recodes are inferred by name** and labelled `inferred`. Confirming them
  needs the OA21 to ward lookups for 2022 and 2026 (about 11 MB each; the Census
  work fetches the 2026 one) and an overlap test. Recommendation: do that once
  with the Census lookup, and only then drop the label.
- **No ONS Code History Database** and **no 2022 to 2026 ward-to-ward table**
  were found, so there is no official successor information.
- **The nine vintages hold only five distinct code lists.** Each of 2023, 2024,
  2025 and 2026 has the same codes and names in May and December (checked on the
  real files), and ONS publishes 2023-05, 2025-12 and 2026-12 only as boundary
  layers (no Names and Codes layer; read for code and name only). So the file
  cannot tell May from December within a year, and boundaries that moved
  between them are not seen. 2022 before December, and the 2023-12 to 2024-05
  step, are not covered.
- **The 2022 layer has one duplicated code**, `E05014284`, in two rows
  ("Hunmanby & Sherburn (part Ryedale)" and "(part Scarborough)"). We keep one
  code with two names; it counts as renamed (to "Hunmanby & Sherburn").
- **Boundary changes under an unchanged code and name are not detected**
  (needs geometry or OA overlap); "unchanged" means code and name.
- **Code reuse** (the same code meaning a different ward later) cannot be
  excluded; GSS policy was not checked.
- **Nomis's list was read once** (2026-12-06) and is committed, not refreshed.
  Nomis answers HTTP 200 with an empty body for a missing code, so the link
  checker validates bodies.
- **MapIt** (generation 60 = May 2026): terms, licence text and anonymous quota are
  unverified, and whether it equals the ONS December 2026 wards is unproven.
- Only wards are covered; authorities and other levels have no history yet.

### Release
One published edition of a dataset, such as one NSPL quarter. A release
has a vintage.

## Boundary data (as published by ONS)

### Resolution codes
([ONS: digital boundaries](https://www.ons.gov.uk/methodology/geography/geographicalproducts/digitalboundaries))
How much a boundary was simplified before ONS published it, and where the
edge is drawn. These are ONS's own descriptions:

| Code | ONS description | Used here |
| --- | --- | --- |
| `BFC` | Full resolution, clipped to the coastline (Mean High Water mark) | Yes, when no `BGC` exists for the vintage. Largest files |
| `BFE` | Full resolution, extent of the realm (usually Mean Low Water) | No: includes tidal water |
| `BGC` | Generalised (20 m), clipped to the coastline | Yes, preferred |
| `BUC` | Ultra generalised (500 m), clipped to the coastline | No: merges small urban areas and creates false neighbours |

ONS's catalogue also holds `BSC` layers. The ONS boundary page does not
describe them, so we do not use them.

We take the latest vintage and, at that vintage, `BGC` if it exists,
otherwise `BFC`. Our own [simplification](#simplification) runs afterwards.
Boundary products are supplied under the
[Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)
(see [Attribution](#attribution)).

### BNG (British National Grid, EPSG:27700)
([EPSG:27700](https://epsg.io/27700))
A flat coordinate system in metres, used for every boundary we store.
Coordinates are `[easting, northing]` metres, not latitude and longitude.
It gives uniform distances, and an SVG can draw it directly by flipping the
y axis.

### NSPL (National Statistics Postcode Lookup)
([Open Geography portal](https://geoportal.statistics.gov.uk/))
An ONS table with one row per postcode unit giving the code of the OA,
LSOA, MSOA, ward, LAD, region and nation it falls in. Published quarterly
(February, May, August, November). It is our only source of "which
postcodes are in which area".

### Live postcode
An NSPL row with no termination date (`doterm` empty). Terminated postcodes
are dropped.

### Hosted table / FeatureServer
([ArcGIS REST: query](https://developers.arcgis.com/rest/services-reference/enterprise/query-feature-service-layer/))
How ONS exposes data: an ArcGIS web service, paged at 1,000–2,000 rows. For
tables too large to page, ONS also offers a one-file CSV export through the
ArcGIS Hub.

### Attribution
Everything we publish from ONS data must carry ONS's required statements.
Which statements apply to which data, and the licences for code and data,
are in [NOTICE.md](NOTICE.md)
([ONS licences](https://www.ons.gov.uk/methodology/geography/licences)).
Built data records them, and rendered maps print them in their footer.

## Our derived data

### Majority sector
A postcode sector has no published boundary, so we assign each OA to the
one sector that holds the **most live postcodes in that OA** (ties go to
the alphabetically first sector). Used to draw sectors as unions of OAs.
About 20% of OAs straddle two or more sectors, so sector shapes are
approximate at their edges. See `pipeline/lookup.ts` for how this could be
revisited.

### Neighbour
Two areas at the same level are neighbours when their boundaries share a
segment of non-zero length. Meeting at a single corner point does not
count. Symmetric: if A neighbours B then B neighbours A.
Neighbours are found from boundaries that share an arc in the ONS data. Where
ONS edges don't coincide exactly, a real neighbour can be missed (known case:
Berwick North and Berwick West with Ord). We accept this for now.

### Dissolve (merge)
Combining many areas into one by removing the shared boundaries between
them, e.g. LADs into a region. Regions and nations are made this way
because ONS publishes no region boundaries.

### Postal outline
A derived, approximate shape for a postcode sector, district or area. Each OA is assigned to its [majority sector](#majority-sector); sector shapes are unions of those OAs, district shapes unions of sectors, and area shapes unions of districts. A sector view is the lowest denominator and may additionally show tiny unlabelled postcode-unit dots. No identity markers or pills are used.

### Real boundary
A shape published by ONS: wards, and the local authorities, regions and nations
[dissolved](#dissolve-merge) from them. Maps outline or shade these and draw no other
boundary. Postcode areas, districts and sectors are never drawn as shapes.

### Outlines
The shapes of local authorities, regions and nations, [dissolved](#dissolve-merge) from
the ward boundaries over the same arcs as the wards, in `data/england-wales.topo.json`
(built by `mise run data -- topology`). Every point is tagged with the map tier it is
for, so a nation map keeps about 1 km² of detail, a region 0.3 km² and an authority
0.1 km²; the precision of the coordinates is the same for all. In Wales, which has no regions, the
authorities are the next level down from the nation.

## Geometry formats

### GeoJSON
([RFC 7946](https://datatracker.ietf.org/doc/html/rfc7946))
Plain JSON features with coordinates. Our intermediate format, one feature
per line.

### TopoJSON
([topojson/topojson](https://github.com/topojson/topojson),
[specification](https://github.com/topojson/topojson-specification))
An extension of GeoJSON that encodes topology: each shared boundary is
stored once as an [arc] and areas refer to arcs. Smaller than GeoJSON, and shared boundaries are exact, so
neighbours can be found without geometry tests.

[arc]: #arc

### Arc
A sequence of points forming one stretch of boundary shared by one or two
areas. The unit that [simplification](#simplification) and
[quantisation](#quantisation) act on.

### Quantisation
([topojson-server](https://github.com/topojson/topojson-server),
[topojson-client](https://github.com/topojson/topojson-client))
Rounding every coordinate onto an integer grid, then storing arcs as
differences between consecutive points. Our own step. The grid size is
recorded in the output, so a build can be reproduced.

### Simplification
([topojson-simplify](https://github.com/topojson/topojson-simplify))
Removing points from arcs until the shape changes by less than a chosen
tolerance (in BNG metres). Because arcs are shared, a boundary is
simplified once for both neighbours, and no gaps appear.

## Pipeline

### Step
One named function of the pipeline: take inputs, produce a file. A step
that needs the network says so in its name or its options.

### Cache
`data/cache/`. Everything fetched or intermediate. Never committed. Each
cached file has a sidecar `.meta.json` recording its source, vintage, fetch
time and size.

### Built data
`data/*.json` and `data/*.topo.json`. The deterministic, committed output
of the pipeline: stable key order, one record per line, so git diffs show
real changes.

### Packed topology
`<name>.head.txt` (the TopoJSON without its arcs) and `<name>.arcs.bin` (the arcs as
varint bytes, `src/arcs.ts`), written beside each `<name>.topo.json` by the `topology`,
`postal` and `pack` steps. This is what the runtime loads: parsed arcs were ~80 MB of
heap, the bytes are ~2 MB. The `.topo.json` stays the pipeline's source. The three file
names are defined once, in `src/data-files.ts`, which also says why the head is `.txt`
(wrangler evaluates a `.json` import at Worker startup).

### Topology schema
`src/topology-schema.ts`: the zod schemas of a topology (its head, arcs, objects and the
administrative objects). Data is parsed with them where it enters the program; the types
are inferred, so nothing casts what the topojson libraries return. The arcs are parsed at
build time only (880,000 points); a runtime reads the head and decodes arcs from bytes.

### Budgets
`src/limits.ts`: every number the project is held to (Worker CPU, asset file count and
size, deploy time, memory per site worker, the ward index size) with its source. The
docs, tests and the site build take them from there.

### Names that look alike
`pipeline/geometry.ts` wraps the topojson libraries (typed, parsed); `src/place-map/draw.ts`
holds the screen-space polygon work for a map (clip, thin, path); `src/outlines.ts` decodes the
authority, region and nation shapes from the administrative topology and `src/ward-shapes.ts`
the ward shapes (the Worker holds neither: it has `src/wards.ts`, the index without geometry).
`outlineFile` in `pipeline/geometry.ts` writes a topology file, one geometry and one arc per line.

### Fetch policy
Offline by default. A step that would need the network and finds nothing
cached **fails** and tells you which flag to pass:

| Flag | Meaning |
| --- | --- |
| *(none)* | Use the cache only. A missing file is an error |
| `--fetch` | Fetch what is **missing**. Never touches existing files |
| `--refetch` | Replace files that already exist. Implies `--fetch` |

## Datasets and indicators (enrichment)

### Dataset
One source of numbers joined to areas by [GSS code](#gss-code), with a record
in `data/datasets.json`: its publisher, the source tables, `sourceGeography`
(what it was published at, e.g. `OA21`), `outputGeography` (what we store, e.g.
`WD26`), `vintage`, `method`, `lookupVintage`, `fetchedAt`, licence,
attribution and indicators. The numbers live in `data/indicators/<id>.json`:
integer counts only, nested per area (`areas[code].ethnicity.white`), keyed by GSS code.
An area with no data is absent from the file (never null or zero).

### Indicator
A named measure derived from stored fields (paths such as `ethnicity.white`): a plain count (`population`) or
parts over a denominator (`noCar` is no-car households over all households).
Percentages are never stored, they are computed at run time. An indicator is
neutral: `higherIs` is always `neutral`, because a rank is not a quality ranking.

### Rank scope
A rank only means something against a stated group: the wards of the same
local authority, or all wards in England and Wales. Output always names the
scope next to the rank (`rankScope`).

### Best-fit
How a lookup assigns an Output Area to a ward that it does not sit wholly
inside: the whole OA goes to the ward holding most of it (or its population
centroid). Numbers summed from OAs to wards by a best-fit lookup are an
approximation of that ward, and say so (`method`, flag `approximateGeography`).

### Vintage vs lookup vintage
The `vintage` of a dataset is the date its numbers describe (Census 2021:
21 March 2021). The `lookupVintage` is the vintage of the lookup used to move
them to another geography (`OA21_WD26_LAD26_EW_LU`: May 2026). The two differ
by design; changing the lookup changes the sums, so both are recorded.

### Small numbers
Census 2021 is protected by targeted record swapping and by a cell-key method
that adds random noise to cell counts; ONS says small counts "were more likely
to have been perturbed than large counts" (wording in [NOTICE.md](NOTICE.md)).
The smaller the count, the larger the share of it that may be noise: three
people of noise is three percentage points on 100 and fifteen on 20.

Our rule, stored in every dataset record (`smallNumbers`) so every tool, page
and map applies it the same way:

- **`denominatorBelow: 100`**: a ratio whose denominator (its total) is under
  100 is flagged `smallNumbers`. Show it with a warning and do not rank or
  compare it closely. Counts are always shown as stored.
- **`percentDecimals: 0`**: percentages are whole numbers. A decimal would claim
  precision the noise does not allow, and even at 100 or more a difference of a
  point or two between areas is within noise.

**This is our own conservative choice.** ONS gives no numeric threshold for
"small"; 100 and 0 decimals were proposed here and accepted by the maintainer.
Change them in `SMALL_NUMBERS` in `pipeline/census.ts` and re-run the step; do
not special-case a consumer. In the real data it affects the nine wards under
500 residents (mostly City of London and Isles of Scilly) and three wards with
under 100 households.

Totals differ between tables and from published ward figures by a few counts,
and that is expected.
