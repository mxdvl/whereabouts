/**
 * EXPERIMENT (not in CI, not in `mise run check`): dissolve and simplify the postal outlines in DuckDB
 * (spatial extension, GEOS) against the JS topology code, on the same cached inputs. Offline except
 * for the one-off `INSTALL spatial` (stage `install`). Results: docs/design/duckdb-dissolve.md.
 *
 *   node pipeline/experiments/duckdb-dissolve.ts all        # everything, each stage in its own process
 *   node pipeline/experiments/duckdb-dissolve.ts <stage> [level|arg]
 *
 * Each stage runs as a child under `/usr/bin/time -l` so its peak resident memory is its own. Scratch
 * files are in /tmp; one line of JSON per measurement goes to /tmp/duckdb-dissolve.jsonl.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { feature } from "topojson-client";
import { topology } from "topojson-server";
import type { Feature } from "../geo.ts";
import { OA_NDJSON } from "../oa.ts";
import { NSPL_CSV } from "../nspl.ts";
import { area } from "../geometry.ts";
import { groundArea, majoritySectors, readOaPostcodes, simplifiedPostal, type PostalLevel } from "../postal.ts";
import { dissolve, solid, type Stored } from "../tiered-topology.ts";
import { districtOf, areaOf } from "../postal.ts";

const DB = "/tmp/duckdb-dissolve.duckdb";
const LOG = "/tmp/duckdb-dissolve.jsonl";
const LEVELS = ["sectors", "districts", "areas"] as const;
const THREADS = Number(process.env["DUCK_THREADS"] ?? 0);
const record = (row: Record<string, unknown>) => {
  appendFileSync(LOG, `${JSON.stringify(row)}\n`);
  console.log(JSON.stringify(row));
};
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1e6; };
const now = () => performance.now() / 1000;

async function open(): Promise<DuckDBConnection> {
  const instance = await DuckDBInstance.create(DB);
  const c = await instance.connect();
  await c.run("LOAD spatial");
  if (THREADS > 0) await c.run(`SET threads = ${THREADS}`);
  return c;
}
const rows = async (c: DuckDBConnection, sql: string) => (await c.runAndReadAll(sql)).getRowObjectsJson() as Record<string, string>[];
const timed = async <T>(label: string, run: () => Promise<T>) => {
  const [t0, c0] = [now(), cpu()];
  const value = await run();
  return { value, wall: now() - t0, cpu: cpu() - c0, label };
};

const sectorSql = (p: string) => `left(${p}, length(${p}) - 2)`;
/** SQL key of a level from a sector code. */
const keyOf = (level: PostalLevel) => level === "sectors" ? "sector" : level === "districts" ? "split_part(sector, ' ', 1)" : "regexp_extract(sector, '^[A-Z]+')";

// ---------- JS baseline ----------
async function jsStage(level: PostalLevel) {
  const [t0] = [now()];
  const oas = readFileSync(OA_NDJSON, "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Feature);
  const tRead = now() - t0;
  const assign = await timed("assign", async () => majoritySectors(await readOaPostcodes(NSPL_CSV)));
  const assignment = assign.value;
  const built = await timed("topology", async () => {
    const b = topology({ oas: { type: "FeatureCollection", features: [...oas] } } as never);
    const geometries = (b.objects["oas"] as unknown as { geometries: (Stored & { properties: { code: string } })[] }).geometries.map((g) => solid(b as never, g) as Stored & { properties: { code: string } });
    return { b, geometries };
  });
  const key = (oa: string): string | undefined => {
    const s = assignment.get(oa);
    return s === undefined ? undefined : level === "sectors" ? s : level === "districts" ? districtOf(s) : areaOf(districtOf(s));
  };
  const shaped = await timed("dissolve", async () => {
    const groups = new Map<string, (Stored & { properties: { code: string } })[]>();
    for (const g of built.value.geometries) {
      const k = key(g.properties.code);
      if (k !== undefined) (groups.get(k) ?? groups.set(k, []).get(k)!).push(g);
    }
    return [...groups].toSorted(([a], [b]) => a.localeCompare(b, "en", { numeric: true })).map(([code, members]) => ({
      type: "Feature" as const, properties: { code },
      geometry: (feature(built.value.b as never, { ...dissolve(built.value.b as never, members), properties: {} } as never) as unknown as { geometry: GeoJSON.MultiPolygon }).geometry,
    }));
  });
  const covered = oas.filter((o) => assignment.has(String(o.properties["code"]))).reduce((s, o) => s + groundArea(o.geometry as never), 0);
  const total = shaped.value.reduce((s, f) => s + area(f.geometry), 0);
  const polygons = shaped.value.reduce((s, f) => s + f.geometry.coordinates.length, 0);
  const holes = shaped.value.reduce((s, f) => s + f.geometry.coordinates.reduce((h, p) => h + p.length - 1, 0), 0);
  const vertices = shaped.value.reduce((s, f) => s + f.geometry.coordinates.flat(2).length / 2, 0);
  writeFileSync(`/tmp/js-${level}.ndjson`, shaped.value.map((f) => JSON.stringify(f)).join("\n"));
  const simp = await timed("simplify", async () => {
    const t = simplifiedPostal(level, shaped.value as never);
    const fc = feature(t as never, t.objects[level]!) as unknown as { features: Feature[] };
    return { t, fc };
  });
  const sv = simp.value.fc.features.reduce((s, f) => s + (f.geometry as unknown as GeoJSON.MultiPolygon).coordinates.flat(3).length / 2, 0);
  writeFileSync(`/tmp/js-${level}-simplified.ndjson`, simp.value.fc.features.map((f) => JSON.stringify(f)).join("\n"));
  record({ engine: "js", level, readJsonS: tRead, assignS: assign.wall, topologyS: built.wall, topologyCpuS: built.cpu, dissolveS: shaped.wall, dissolveCpuS: shaped.cpu, shapes: shaped.value.length, covered, total, polygons, holes, vertices, simplifyS: simp.wall, simplifyCpuS: simp.cpu, simplifiedVertices: sv, arcs: simp.value.t.arcs.length });
}

// ---------- DuckDB ----------
async function install() {
  const instance = await DuckDBInstance.create(":memory:");
  await (await instance.connect()).run("INSTALL spatial");
}

async function prep() {
  const c = await open();
  const load = await timed("load", async () => c.run(`create or replace table oas_raw as select json_extract_string(properties, '$.code') code, ST_GeomFromGeoJSON(geometry) geom from read_json('${OA_NDJSON}', format = 'newline_delimited', columns = {properties: 'JSON', geometry: 'JSON'})`));
  const fix = await timed("makevalid", async () => c.run(`create or replace table oas as select code, case when ST_IsValid(geom) then geom else ST_CollectionExtract(coalesce(try(ST_MakeValid(geom)), ST_Buffer(geom, 0)), 3) end geom, not ST_IsValid(geom) was_invalid from oas_raw`));
  const assign = await timed("assign", async () => {
    await c.run(`create or replace table assignment as
      with p as (select pcds, oa21cd from read_csv('${NSPL_CSV}', all_varchar = true) where (doterm is null or doterm = '') and ctry25cd in ('E92000001', 'W92000004')),
      n as (select oa21cd oa, ${sectorSql("pcds")} sector, count(*) n from p group by all)
      select oa, arg_min(sector, (-n, sector)) sector from n group by oa`);
  }).catch(async () => {
    // The country column name varies by NSPL edition: find it.
    const [{ column_name }] = (await rows(c, `select column_name from (describe select * from read_csv('${NSPL_CSV}', all_varchar = true)) where column_name ~ '^ctry\\d\\dcd$'`)) as [{ column_name: string }];
    return timed("assign", async () => c.run(`create or replace table assignment as
      with p as (select pcds, oa21cd from read_csv('${NSPL_CSV}', all_varchar = true) where (doterm is null or doterm = '') and ${column_name} in ('E92000001', 'W92000004')),
      n as (select oa21cd oa, ${sectorSql("pcds")} sector, count(*) n from p group by all)
      select oa, arg_min(sector, (-n, sector)) sector from n group by oa`));
  });
  const [{ invalid }] = (await rows(c, "select count(*) filter (where was_invalid) invalid from oas")) as [{ invalid: string }];
  const jsAssign = majoritySectors(await readOaPostcodes(NSPL_CSV));
  const duck = new Map((await rows(c, "select oa, sector from assignment")).map((r) => [r["oa"]!, r["sector"]!]));
  const differ = [...jsAssign].filter(([oa, s]) => duck.get(oa) !== s).length;
  record({ engine: "duck", stage: "prep", loadS: load.wall, makeValidS: fix.wall, assignS: assign.wall, invalidOas: Number(invalid), assignmentsDifferingFromJs: differ, oasAssigned: duck.size });
}

async function union(fn: "ST_Union_Agg" | "ST_CoverageUnion_Agg", level: PostalLevel) {
  const c = await open();
  const table = `${fn === "ST_Union_Agg" ? "u" : "cu"}_${level}`;
  const threads = (await rows(c, "select current_setting('threads') t"))[0]!["t"];
  let error: string | undefined;
  const r = await timed(table, async () => {
    try {
      await c.run(`create or replace table ${table} as select ${keyOf(level)} code, ${fn}(geom) geom from oas join assignment on code = oa group by all order by code`);
    } catch (e) { error = String(e).split("\n")[0]; }
  });
  record({ engine: "duck", fn, level, threads, wallS: r.wall, cpuS: r.cpu, parallelism: r.cpu / r.wall, error });
}

/** Area, validity, polygon/hole/vertex counts of a table against the OAs' area. */
async function stats(table: string, tag: string) {
  const c = await open();
  const [covered] = await rows(c, "select sum(ST_Area(geom)) a from oas join assignment on code = oa");
  const [s] = await rows(c, `select count(*) shapes, sum(ST_Area(geom)) a, count(*) filter (where ST_IsValid(geom)) valid, sum(ST_NumGeometries(geom)) polygons,
    sum((select sum(ST_NumInteriorRings(d.geom)) from (select unnest(ST_Dump(geom)) d) as d)) holes, sum(ST_NPoints(geom)) vertices from ${table}`);
  record({ engine: "duck", stage: "stats", table, tag, ...s, oaAreaCovered: covered!["a"] });
}

/**
 * Edges between neighbours. Pairs are 200 neighbouring sectors sampled (by hash) from the full-detail
 * union. For each pair and variant table: vertices of A near the reference shared line that are not on B's
 * boundary (and the reverse), overlap area, and, for the whole table, overlap of the national union.
 */
async function edges(table: string, tag: string, tolerance: number) {
  const c = await open();
  await c.run(`create table if not exists pairs as select a.code a, b.code b from u_sectors a join u_sectors b on a.code < b.code and ST_Intersects(a.geom, b.geom)
    where ST_Length(ST_Intersection(ST_Boundary(a.geom), ST_Boundary(b.geom))) > 0 order by hash(a.code || b.code) limit 200`);
  const [r] = await rows(c, `with t as (select code, geom from ${table}), ref as (select code, geom from u_sectors),
    j as (select p.a, p.b, ta.geom ga, tb.geom gb, ST_Intersection(ST_Boundary(ra.geom), ST_Boundary(rb.geom)) shared
          from pairs p join t ta on ta.code = p.a join t tb on tb.code = p.b join ref ra on ra.code = p.a join ref rb on rb.code = p.b),
    v as (select a, b, 'a' side, unnest(ST_Dump(ST_Points(ga))).geom pt, shared, gb other from j union all select a, b, 'b', unnest(ST_Dump(ST_Points(gb))).geom, shared, ga from j),
    m as (select a, b, pt, ST_Distance(pt, ST_Boundary(other)) off from v where ST_Distance(pt, shared) <= ${tolerance})
    select count(*) nearVertices, count(*) filter (where off > 1e-6) vertexNotOnNeighbour, count(distinct (a, b)) filter (where off > 1e-6) pairsWithStray from m`);
  const [o] = await rows(c, `select sum(ST_Area(ST_Intersection(ta.geom, tb.geom))) overlapM2, count(*) filter (where ST_Area(ST_Intersection(ta.geom, tb.geom)) > 0.01) pairsOverlapping from pairs p join ${table} ta on ta.code = p.a join ${table} tb on tb.code = p.b`);
  const [n] = await rows(c, `select ST_Area(g) unionArea, (select sum(ST_Area(geom)) from ${table}) sumArea from (select ST_Union_Agg(ST_MakeValid(geom)) g from ${table})`).catch(() => [{}] as Record<string, string>[]);
  const [h] = await rows(c, `select sum(ST_NumInteriorRings(d.geom)) holes from (select unnest(ST_Dump(ST_Union_Agg(ST_MakeValid(geom)))) d from ${table}) as d`).catch(() => [{}] as Record<string, string>[]);
  record({ engine: "duck", stage: "edges", table, tag, tolerance, ...r, ...o, nationalUnionArea: n?.["unionArea"], tableSumArea: n?.["sumArea"], nationalUnionHoles: h?.["holes"] });
}

/** ST_CoverageSimplify (topology preserving) and plain ST_SimplifyPreserveTopology, sectors. */
async function simplifyDuck(kind: "coverage" | "plain", tolerance: number) {
  const c = await open();
  const table = `${kind === "coverage" ? "cs" : "sp"}_${tolerance}`;
  const r = await timed(table, async () => {
    // The aggregate returns one GeometryCollection in input order; `ORDER BY` makes that order certain.
    // (As a window function, `over ()`, it repeats the whole collection on every row: 10 GB and no end.)
    if (kind === "coverage") await c.run(`create or replace table ${table} as
      with s as (select ST_CoverageSimplify_Agg(geom, ${tolerance} order by code) g from u_sectors),
      p as (select unnest(ST_Dump(g)) x from s),
      d as (select x.path[1] i, ST_Collect(list(x.geom)) geom from p group by i),
      o as (select row_number() over (order by code) i, code from u_sectors)
      select o.code, d.geom from d join o using (i)`);
    else await c.run(`create or replace table ${table} as select code, ST_SimplifyPreserveTopology(geom, ${tolerance}) geom from u_sectors`);
  });
  const [v] = await rows(c, `select sum(ST_NPoints(geom)) vertices, count(*) filter (where ST_IsValid(geom)) valid, count(*) n,
    count(*) filter (where not ST_Intersects(geom, (select geom from u_sectors where u_sectors.code = ${table}.code))) matchesWrongShape from ${table}`);
  record({ engine: "duck", stage: "simplify", kind, tolerance, wallS: r.wall, cpuS: r.cpu, ...v });
}

/** Load a JS-made ndjson of features as a table, to measure it with the same SQL. */
async function loadJs(file: string, table: string) {
  const c = await open();
  await c.run(`create or replace table ${table} as select json_extract_string(properties, '$.code') code, ST_GeomFromGeoJSON(geometry) geom from read_json('${file}', format = 'newline_delimited', columns = {properties: 'JSON', geometry: 'JSON'})`);
}

/** Round trip: DuckDB shapes -> GeoJSON per level -> `topology()` with the three levels over shared arcs. */
async function roundTrip() {
  const c = await open();
  const out = await timed("export", async () => {
    for (const level of LEVELS) await c.run(`copy (select code, geom from u_${level} order by code) to '/tmp/duck-${level}.geojsonl' with (format gdal, driver 'GeoJSONSeq')`);
  });
  const read = (level: string) => readFileSync(`/tmp/duck-${level}.geojsonl`, "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Feature);
  const tRead = await timed("read", async () => Object.fromEntries(LEVELS.map((l) => [l, { type: "FeatureCollection", features: read(l) }])));
  const topo = await timed("topology", async () => topology(tRead.value as never));
  const arcsDuck = topo.value.arcs.length;
  // Same from the JS shapes, to compare the arcs.
  const js = Object.fromEntries(LEVELS.map((l) => [l, { type: "FeatureCollection", features: readFileSync(`/tmp/js-${l}.ndjson`, "utf8").split("\n").filter((x) => x !== "").map((x) => JSON.parse(x)) }]));
  const topoJs = await timed("topologyJs", async () => topology(js as never));
  const simp = await timed("simplify", async () => LEVELS.map((l) => simplifiedPostal(l, tRead.value[l]!.features as never).arcs.length));
  record({ engine: "duck", stage: "roundTrip", exportS: out.wall, readJsonS: tRead.wall, topologyS: topo.wall, arcsFromDuck: arcsDuck, topologyFromJsShapesS: topoJs.wall, arcsFromJsShapes: topoJs.value.arcs.length, simplifyPerLevelS: simp.wall, simplifiedArcs: simp.value });
}

// ---------- pictures ----------
/** SVG of the features whose code starts with `prefix`, JS (red) over DuckDB (blue), one panel each. */
async function pictures() {
  const jobs = [
    { name: "hp11-1", prefix: "HP11", focus: "HP11 1" },
    { name: "e15", prefix: "E15 ", focus: "E15" },
    { name: "ld", prefix: "LD", focus: "LD" },
  ];
  const c = await open();
  const variants = JSON.parse(process.env["PICTURE_VARIANTS"] ?? '{"coverage":"cs_10","plain":"sp_10"}') as Record<string, string>;
  await c.run(`create or replace table js_simplified as select json_extract_string(properties, '$.code') code, ST_GeomFromGeoJSON(geometry) geom from read_json('/tmp/js-sectors-simplified.ndjson', format = 'newline_delimited', columns = {properties: 'JSON', geometry: 'JSON'})`);
  for (const { name, prefix } of jobs) {
    const panels: [string, string][] = [["JS presimplify 2000 m²", "js_simplified"], ["ST_CoverageSimplify", variants["coverage"]!], ["ST_SimplifyPreserveTopology", variants["plain"]!]];
    const where = `code like '${prefix}%'`;
    const [box] = await rows(c, `select min(ST_XMin(geom)) x0, min(ST_YMin(geom)) y0, max(ST_XMax(geom)) x1, max(ST_YMax(geom)) y1 from u_sectors where ${where}`);
    const [x0, y0, x1, y1] = [Number(box!["x0"]), Number(box!["y0"]), Number(box!["x1"]), Number(box!["y1"])];
    const w = 600; const scale = w / (x1 - x0); const h = (y1 - y0) * scale;
    const parts: string[] = [];
    for (const [i, [label, table]] of panels.entries()) {
      const shapes = await rows(c, `select code, ST_AsGeoJSON(geom) g, ST_NPoints(geom) n from ${table} where ${where}`);
      const vertices = shapes.reduce((sum, r) => sum + Number(r["n"]), 0);
      const path = (g: GeoJSON.Polygon | GeoJSON.MultiPolygon) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates).flat().map((ring) => `M${ring.map(([x, y]) => `${((x! - x0) * scale).toFixed(1)},${((y1 - y!) * scale).toFixed(1)}`).join("L")}Z`).join("");
      for (const r of shapes) r["d"] = path(JSON.parse(r["g"]!));
      parts.push(`<g transform="translate(${i * (w + 20)},24)"><text x="0" y="-8" font-size="14" font-family="sans-serif">${label} — ${vertices} vertices</text>${shapes.map((r) => `<path d="${r["d"]}" fill="${i === 0 ? "#fde" : i === 1 ? "#def" : "#efd"}" stroke="#333" stroke-width="0.6" fill-opacity="0.7"/>`).join("")}</g>`);
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${3 * (w + 20)}" height="${h + 40}" viewBox="0 0 ${3 * (w + 20)} ${h + 40}"><rect width="100%" height="100%" fill="white"/>${parts.join("")}</svg>`;
    writeFileSync(`/tmp/sectors-${name}.svg`, svg);
    spawnSync("resvg", [`/tmp/sectors-${name}.svg`, `/tmp/sectors-${name}.png`]);
  }
}

// ---------- driver ----------
function child(...args: string[]) {
  const started = now();
  const r = spawnSync("/usr/bin/time", ["-l", process.execPath, import.meta.filename, ...args], { encoding: "utf8", maxBuffer: 1 << 28 });
  const peak = /(\d+)\s+maximum resident set size/.exec(r.stderr)?.[1];
  const line = { stage: args.join(" "), exit: r.status, wallS: now() - started, peakRssMB: peak === undefined ? undefined : Math.round(Number(peak) / 1e6) };
  appendFileSync(LOG, `${JSON.stringify({ process: line })}\n`);
  console.log(r.stdout.trim());
  if (r.status !== 0) console.log(r.stderr.split("\n").slice(0, 8).join("\n"));
  console.log(JSON.stringify({ process: line }));
}

const [stage, arg, arg2] = process.argv.slice(2);
switch (stage) {
  case "install": await install(); break;
  case "js": await jsStage(arg as PostalLevel); break;
  case "prep": await prep(); break;
  case "union": await union(arg as "ST_Union_Agg", arg2 as PostalLevel); break;
  case "stats": await stats(arg!, arg2 ?? ""); break;
  case "edges": await edges(arg!, arg2 ?? "", Number(process.argv[5] ?? 0)); break;
  case "simplify": await simplifyDuck(arg as "coverage", Number(arg2)); break;
  case "loadjs": await loadJs(arg!, arg2!); break;
  case "roundtrip": await roundTrip(); break;
  case "pictures": await pictures(); break;
  case "all": {
    writeFileSync(LOG, "");
    for (const level of LEVELS) child("js", level);
    child("prep");
    for (const level of LEVELS) { child("union", "ST_Union_Agg", level); child("union", "ST_CoverageUnion_Agg", level); }
    child("loadjs", "/tmp/js-sectors.ndjson", "js_sectors");
    child("loadjs", "/tmp/js-sectors-simplified.ndjson", "js_simplified");
    for (const t of ["u_sectors", "js_sectors", "u_districts", "u_areas"]) child("stats", t);
    child("edges", "u_sectors", "full", "50");
    child("edges", "js_sectors", "full", "50");
    child("edges", "js_simplified", "js presimplify 2000", "50");
    for (const t of [10, 40, 100, 200]) child("simplify", "coverage", String(t));
    for (const t of [10, 40]) child("simplify", "plain", String(t));
    for (const t of [10, 40, 100]) { child("stats", `cs_${t}`, "coverage"); child("edges", `cs_${t}`, "coverage", "50"); }
    for (const t of [10, 40]) { child("stats", `sp_${t}`, "plain"); child("edges", `sp_${t}`, "plain", "50"); }
    child("stats", "js_simplified", "js");
    child("roundtrip");
    break;
  }
  default: throw new Error(`Unknown stage ${stage}; see the header of this file`);
}

