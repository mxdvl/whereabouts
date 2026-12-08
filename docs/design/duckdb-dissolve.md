# Experiment: dissolve and simplify the postal outlines in DuckDB?

Question: should dissolve, aggregation and simplification move from the JavaScript topology code
(`pipeline/tiered-topology.ts`, `topojson-simplify`) to DuckDB's spatial extension (GEOS)?

**Recommendation: keep JS for dissolve and simplification; do not adopt DuckDB for them.** Keep DuckDB for
what it already does (NSPL and Census joins). Two narrow uses are worth remembering: `ST_CoverageSimplify`
as a cross-check or a replacement for the simplifier if the JS one ever has to be rewritten, and
`ST_IsValid` as a validity audit. Details and numbers below.

Script: `pipeline/experiments/duckdb-dissolve.ts` (`node pipeline/experiments/duckdb-dissolve.ts all`;
not in CI or `mise run check`). Raw lines of every run: `/tmp/duckdb-dissolve.jsonl` (scratch, not committed).

## Setup

- Inputs: `data/cache/output-areas.ndjson` (188,880 OAs, BNG metres) and the cached NSPL; 8,740 sectors, 2,327 districts,
  105 areas. Machine: 10 cores, macOS. DuckDB 2.0.1 with `spatial` (installed once). Each stage ran as its own process
  under `/usr/bin/time -l`, so peak memory is per stage (it includes loading the data).
- Majority-sector assignment in DuckDB (`arg_min(sector, (-n, sector))`) gives exactly the same sector for all 188,846 assigned OAs as `majoritySectors`.
- 96 OAs are invalid in the source (`ST_IsValid`); one of them makes `ST_MakeValid` throw (mixed dimension), so the experiment
  falls back to `ST_Buffer(geom, 0)` for those. The JS code instead drops zero-area polygons (`solid`) and classifies rings by winding.

## 1. Dissolve, OAs to sectors, districts, areas

All levels dissolve from the OAs, as `dissolvePostal` does. JS wall time is for the one shared
topology (built once, 1.1 to 3.0 s, 1.7 to 3.3 s CPU) plus the level's dissolve.

| Level | Engine | Wall | CPU | Threads (CPU ÷ wall) | Peak RSS |
| --- | --- | --- | --- | --- | --- |
| sectors | JS `dissolve` | 0.8 s (+2.0 s topology) | 0.9 s (+2.8) | 1 | 1.2 GB |
| sectors | DuckDB `ST_Union_Agg` | 2.6 s | 10.7 s | 4.1 of 10 | 0.5 GB |
| sectors | DuckDB `ST_CoverageUnion_Agg` | fails | | | |
| districts | JS | 0.5 s (+1.7 s) | 0.5 s (+2.4) | 1 | 1.5 GB |
| districts | DuckDB `ST_Union_Agg` | 2.6 s | 12.3 s | 4.7 of 10 | 0.5 GB |
| areas | JS | 1.0 s (+3.0 s) | 0.9 s (+3.3) | 1 | 1.4 GB |
| areas | DuckDB `ST_Union_Agg` | 5.6 s | 16.5 s | 2.9 of 10 | 0.5 GB |

DuckDB also needs 0.6 s to load the GeoJSON, 0.9 s to repair the 96 invalid OAs and 0.6 s for the assignment (JS: 1.5 s to
parse the NDJSON, 1.2 to 2.8 s for `readOaPostcodes` and `majoritySectors`, which already run NSPL through DuckDB).
Whole pipeline, three levels: JS about 4.3 s of dissolve work, DuckDB about 10.8 s plus 2 s of preparation. JS is 2 to 3 times faster in wall time
and about 10 times cheaper in CPU, because it joins along arcs it already has while GEOS overlays every polygon. DuckDB uses less memory (0.5 vs 1.2 to 1.5 GB).

`ST_CoverageUnion_Agg` (GEOS's fast path for a valid coverage) is the one that would be quick (0.2 s to fail) but it throws
`CoverageUnion cannot process incorrectly noded inputs`: neighbouring OAs do not share all their vertices (see edges, below), so they are not a coverage.

| Check | JS | DuckDB `ST_Union_Agg` |
| --- | --- | --- |
| Sectors area minus OA area (assigned OAs, 151,239.6 km²) | +10,356 m² (7e-8) | −595 m² (4e-9) |
| Sectors valid by `ST_IsValid` | 8,675 of 8,740 | 8,740 of 8,740 |
| Sector polygons / holes | 12,110 / 329 | 12,103 / 339 |
| Districts polygons / holes (DuckDB) | 4,476 / 176 | 4,457 / 180 |
| Areas polygons / holes | 1,267 / 71 | 1,228 / 73 |
| Neighbour pairs (200 sampled) with a vertex near the shared line that is not on the neighbour | 116 | 116 |
| Overlap between those pairs | 0 | 0 |

Both pass the `checkPostal` area tolerance (1e-6). DuckDB's unions are always valid and a bit tighter; JS leaves 65 invalid
sector shapes (cause not investigated), which the maps tolerate. The polygon counts differ by a few dozen
(cause not investigated).

Edges: the sampled pairs show 236 (JS) and 239 (DuckDB) stray vertices out of about 9,700 near shared boundaries **in both full-detail
results**, so neither engine closes gaps that the source OAs already have: those are OA vertices that are not matched by the neighbour's.
The union of all sectors keeps 68 or 69 holes in both. There are no new slivers from either dissolve.

## 2. Simplification

This build has `ST_CoverageSimplify` and the aggregate `ST_CoverageSimplify_Agg` (plus `ST_CoverageClean`,
`ST_CoverageInvalidEdges`). Use the aggregate **with `ORDER BY` and without `OVER ()`**: as a window function it repeats the whole collection on every row (27 min, 10 GB, killed).
As a plain aggregate it returns one GeometryCollection in input order, which is 0.4 s for the whole country.

The JS tier for sectors (`minWeight` 2,000 m² triangle, then quantised to 1e5) gives 896,944 vertices out of 1,203,988. `ST_CoverageSimplify`
takes a distance; 40 m comes closest in vertex count.

| Method | Vertices (shared edges counted twice) | Wall | Pairs overlapping (of 200) | Overlap | Holes in the national union | Area vs OAs |
| --- | --- | --- | --- | --- | --- | --- |
| none (full detail) | 1,203,362 | | 0 | 0 | 69 | |
| JS presimplify, 2,000 m² | 896,944 | 0.4 s | 1 | 23 m² | not measured (invalid shapes) | +7.5 km² |
| `ST_CoverageSimplify` 10 m | 1,159,406 | 0.4 s | 0 | 0 | 68 | +83,000 m² |
| `ST_CoverageSimplify` 40 m | 945,661 | 0.4 s | 0 | 0 | 68 | +5.9 km² |
| `ST_CoverageSimplify` 100 m | 510,018 | 0.5 s | 0 | 0 | 68 | +8.9 km² |
| `ST_SimplifyPreserveTopology` 10 m | 1,096,599 | 0.35 s | 59 | 26,923 m² | 5,957 | −0.8 km² |
| `ST_SimplifyPreserveTopology` 40 m | 665,936 | 0.45 s | 124 | 550,581 m² | 21,270 | −12 km² |

- A topology-preserving coverage simplifier exists and works: every neighbour keeps its edge exactly (0 overlaps, same holes), so it is
  a true alternative to `presimplify` + `simplify`. It is fast (0.4 s) and as good as JS visually (see pictures). Its tolerance is a distance, not a triangle
  weight, and it has no notion of our map tiers (the third coordinate): one run gives one level of detail, so tiers would be one run each, then merged back into arcs.
- Plain `ST_SimplifyPreserveTopology` simplifies each polygon alone, so neighbours stop sharing edges: at 40 m, 124 of 200 pairs overlap (0.55 km² for those pairs) and the national union has 21,270 holes (slivers). Unusable for a tiling.
- Pictures (left JS, centre `ST_CoverageSimplify` 40 m, right `ST_SimplifyPreserveTopology` 40 m, sectors; the right-hand panel shows overlaps and gaps along shared edges):
  - `docs/design/img/sectors-hp11-1.png` (HP11 1 and 2)
  - `docs/design/img/sectors-e15.png` (E15 sectors)
  - `docs/design/img/sectors-ld.png` (LD, 12 sectors)

  JS and coverage results look the same at this scale(HP11 and LD viewed; E15 rendered, not inspected).

## 3. Other aggregation

Profiled first: of the whole `postal` build (about 8 s per level in one process), the only DuckDB-shaped work in JS is the
`majoritySectors` grouping (about 1 s of the 1.2 to 2.8 s of `assign`; the rest is reading NSPL through DuckDB). DuckDB does the same grouping in 0.57 s and agrees on every OA. That
is about 1 s saved on an offline build, so there is **no obvious bottleneck**. The Census and NSPL joins (`census.ts`, `postcodes.ts`) are already
in DuckDB. Nothing else in `pipeline/*.ts` is slow enough to justify a move; I did not move or time anything else.

## 4. What DuckDB cannot replace, and the round trip

The runtime format is shared-arc TopoJSON (`tieredTopology`) and the packed arcs (`src/arcs.ts`): ids of arcs shared by parents and children, tier tags per point, quantisation to a grid. DuckDB has no arcs, tiers or
varints. Feeding it to `tieredTopology`: export each level as GeoJSON (`COPY ... (FORMAT gdal, DRIVER 'GeoJSONSeq')`), `topology()` over the three levels,
then `simplifiedPostal`/`presimplify`. Measured on the three DuckDB unions:

| Step | Time |
| --- | --- |
| Export 3 levels to GeoJSONSeq (53 MB) | 1.0 s |
| Read the JSON | 0.2 s |
| `topology()` of the three levels | 0.2 s |
| Simplify per level | 0.4 s |
| Arcs after `topology()` | 33,677 (JS shapes: 33,836) |

The round trip is cheap and arcs still dedupe across levels, since the unions keep the OA vertices exactly (GeoJSON carries 7 digits, enough for
metres to a tenth). The catch: it replaces `solid`/`dissolve`/`closeRings` (about 100 lines of subtle code) with a second runtime, a one-off extension download in CI and
a coverage that DuckDB cannot make (`ST_CoverageUnion_Agg` fails on the OAs' misaligned edges). Aggregate dissolve in DuckDB is slower, not faster, here.

## Recommendation

- **Dissolve: keep JS.** 2 to 3 times faster, 10 times less CPU, and the same area, no new slivers. DuckDB would need `ST_Union_Agg` (single geometry overlay, 3 to 5 threads busy) and a repair fallback for invalid OAs.
- **Simplification: keep JS for now; `ST_CoverageSimplify_Agg` is the one thing worth keeping in mind.** It is topology preserving and fast, but gives one detail level per run, not the tier tags; adopting it means building arcs, tagging tiers and packing from separate runs, with no gain in speed (0.4 s either way).
- **Joins and group-bys: stay in DuckDB** (already there); the `majoritySectors` grouping could move to SQL (about 1 s) if someone touches it.
- **Never use `ST_SimplifyPreserveTopology`** for a tiling.
- Not worth it: replacing `tieredTopology` or `packArcs`.

Caveats: single machine, one run each (timings vary by about 10%); edge counts in the sampled pairs are relative to the source's own misalignment (236 stray vertices in the unsimplified JS dissolve), so compare, do not read as absolute. The experiment loads OAs from the cache read-only; scratch files are in /tmp.
