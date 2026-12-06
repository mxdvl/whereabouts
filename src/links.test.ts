/**
 * The link graph, on real data and offline: crawl the HTML from `/`, check every
 * internal link, that every kind of page is a few clicks from the start, that
 * relations are mutual, and that HTML and JSON offer the same links.
 */
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadWards, openPostcodes } from "./node.ts";
import { ancestors, linksFor, placeAt, type Level, type Link, type Place } from "./places.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes() };
const HTML = { accept: "text/html" };
const JSON_ = { accept: "application/json" };
const get = (path: string, headers: Record<string, string>) => handle(new Request(`https://example.test${path}`, { headers }), geo);

const SEEDS = [
  "/wards/E05009374", // Hackney Wick
  "/authorities/E09000012", // Hackney
  "/districts/E9",
  "/sectors/E9-5",
  "/postcodes/E15-2GW",
  "/postcodes/CF10-3AE", // Wales
  "/wards/E05011090", // Bryher: an island, no neighbours
  "/wards/E05011091", // St Agnes: an island with no postcodes
  "/regions/E12000007",
  "/nations/W92000004",
  "/areas/E",
];
const MAX_PAGES = 500;
/** A sector lists hundreds of postcodes and an area dozens of districts: follow only a sample of each kind per page. */
const SAMPLE = 4;
const MAX_CLICKS = 6;

const SECTION_LEVEL: Readonly<Record<string, Level>> = {
  nations: "nation", regions: "region", authorities: "authority", wards: "ward", areas: "area", districts: "district", sectors: "sector", postcodes: "postcode",
};
const kind = (path: string): string => (path === "/" ? "home" : path.split("/")[2] === undefined ? `${path.slice(1)} index` : path.split("/")[1]!);

/** Does this path name a page that exists? Cheap, for links we do not fetch. */
function exists(path: string): boolean {
  const [, section, param] = path.split("/");
  if (path === "/") return true;
  if (param === undefined) return section === "areas" || section === "nations";
  const level = SECTION_LEVEL[section!];
  const here = level === undefined ? undefined : placeAt(geo, level, decodeURIComponent(param));
  return here?.path === path;
}

const hrefs = (body: string): string[] => [...body.matchAll(/ href="([^"]*)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&")).filter((h) => h.startsWith("/") && !h.startsWith("/search") && !h.startsWith("/fonts"));

const crumbs = (body: string): string[] => {
  const nav = /<nav aria-label="Breadcrumb">([\s\S]*?)<\/nav>/.exec(body)?.[1];
  return nav === undefined ? [] : hrefs(nav);
};

const fromJson = (page: any): { all: Set<string>; crumbs: string[] } => ({
  all: new Set([...(page.breadcrumb as Link[]).map((b) => b.path), ...Object.values(page.links as Record<string, Link[]>).flat().map((l) => l.path)]),
  crumbs: (page.breadcrumb as Link[]).map((b) => b.path),
});

type Visited = { path: string; depth: number; links: string[] };

test("crawl from /: every link resolves, pages have breadcrumbs, HTML and JSON agree", async () => {
  const seen = new Map<string, Visited>();
  const queue: { path: string; depth: number }[] = [{ path: "/", depth: 0 }, ...SEEDS.map((path) => ({ path, depth: 99 }))];
  const unfetched = new Set<string>();

  while (queue.length > 0 && seen.size < MAX_PAGES) {
    const { path, depth } = queue.shift()!;
    if (seen.has(path)) continue;
    const response = await get(path, HTML);
    equal(response.status, 200, `${path} resolves`);
    const body = await response.text();
    const links = [...new Set(hrefs(body))];
    seen.set(path, { path, depth, links });

    // Every page but / has a breadcrumb that starts at /, ends at itself, and whose links are real pages.
    if (path !== "/") {
      const trail = crumbs(body);
      equal(trail[0], "/", `${path} breadcrumb starts at /`);
      ok(body.includes('<li aria-current="page">'), `${path} breadcrumb ends at the page itself`);
      for (const step of trail) ok(exists(step), `${path}: breadcrumb link ${step} exists`);
    }

    // The same page as JSON offers the same links.
    if (path !== "/") {
      const json = (await (await get(path, JSON_)).json()) as any;
      equal(json.path, path.split("?")[0]);
      const shown = fromJson(json);
      const page = kind(path);
      const chrome = new Set(["/", "/areas", "/nations"]);
      const inHtml = new Set(links.filter((l) => l !== path && !chrome.has(l)));
      const inJson = new Set([...shown.all].filter((l) => l !== path && !chrome.has(l)));
      {
        for (const l of inJson) ok(inHtml.has(l), `${path}: JSON link ${l} is also in the HTML`);
        const extra = [...inHtml].filter((l) => !inJson.has(l));
        // The only HTML-only links are the neighbours drawn on a postcode's map.
        ok(extra.every((l) => page === "postcodes" && l.startsWith("/wards/")), `${path}: HTML-only links ${extra.slice(0, 3)}`);
      }
      deepEqual(crumbs(body).filter((c) => c !== "/" && !c.endsWith("/areas")), shown.crumbs.filter((c) => c !== "/" && c !== "/areas"), `${path} breadcrumbs agree`);
    }

    for (const sub of sample(links, path)) {
      if (!seen.has(sub) && exists(sub)) queue.push({ path: sub, depth: depth + 1 });
      if (!exists(sub)) unfetched.add(sub);
    }
    for (const l of links) if (!exists(l)) unfetched.add(l);
  }

  equal([...unfetched].length, 0, `links to nothing: ${[...unfetched].slice(0, 5)}`);
  const kinds = new Set([...seen.keys()].map(kind));
  for (const wanted of ["home", "nations index", "areas index", "nations", "regions", "authorities", "wards", "areas", "districts", "sectors", "postcodes"]) {
    ok(kinds.has(wanted), `crawl reached a ${wanted} page`);
  }
  console.log(`crawled ${seen.size} pages, ${[...seen.values()].reduce((n, v) => n + v.links.length, 0)} links, kinds: ${[...kinds].join(", ")}`);
});

/** At most SAMPLE links per kind of page, but always the seeds and anything in a seed's breadcrumb. */
function sample(links: readonly string[], from: string): string[] {
  const counts = new Map<string, number>();
  return links.filter((l) => {
    if (l === from || SEEDS.includes(l)) return true;
    const k = kind(l);
    counts.set(k, (counts.get(k) ?? 0) + 1);
    return counts.get(k)! <= SAMPLE;
  });
}

test("every kind of page is within six clicks of /, along real links", async () => {
  const targets = SEEDS.map((path) => ({ path, place: placeAt(geo, SECTION_LEVEL[path.split("/")[1]!]!, path.split("/")[2]!)! }));
  let longest = 0;
  for (const { path, place } of targets) {
    // The click path: Home, the hierarchy's index if any, then each ancestor, then the page.
    const chain = [...ancestors(geo, place).map((p) => p.path), place.path];
    const start = place.level === "area" || place.level === "district" || place.level === "sector" || place.level === "postcode" ? ["/", "/areas"] : ["/", "/nations"];
    const route = [...start, ...chain.filter((p) => !start.includes(p))];
    // England and Wales are on /nations; the first ancestor of a ward is its nation.
    for (let i = 0; i + 1 < route.length; i++) {
      const body = await (await get(route[i]!, HTML)).text();
      ok(hrefs(body).includes(route[i + 1]!), `${route[i]} links to ${route[i + 1]}`);
    }
    equal(route.at(-1), path);
    ok(route.length - 1 <= MAX_CLICKS, `${path} is ${route.length - 1} clicks from /`);
    longest = Math.max(longest, route.length - 1);
  }
  console.log(`longest click path: ${longest}`);
});

const ALL_LEVELS = Object.values(SECTION_LEVEL);

test("relations are symmetric", () => {
  const places: Place[] = SEEDS.map((p) => placeAt(geo, SECTION_LEVEL[p.split("/")[1]!]!, p.split("/")[2]!)!);
  places.push(placeAt(geo, "authority", "E06000053")!, placeAt(geo, "nation", "E92000001")!, placeAt(geo, "district", "CF10")!);
  let checked = 0;
  for (const here of places) {
    const { links } = linksFor(geo, here);
    for (const child of links.down) {
      ok(linksFor(geo, child).links.up.some((u) => u.path === here.path), `${child.path} has ${here.path} above it`);
      checked++;
    }
    for (const parent of links.up) {
      const down = linksFor(geo, parent).links.down;
      // A sector shows only the first postcodes, so a postcode may be absent from a capped list.
      ok(down.some((d) => d.path === here.path) || parent.level === "sector", `${parent.path} lists ${here.path}`);
      checked++;
    }
    for (const next of links.across) {
      ok(linksFor(geo, next).links.across.some((a) => a.path === here.path), `${next.path} is next to ${here.path}`);
      checked++;
    }
    for (const other of links.also) {
      const pair = new Set([here.level, other.level]);
      const mutual = (pair.has("ward") && (pair.has("sector") || pair.has("district"))) || (pair.has("district") && pair.has("authority"));
      if (!mutual) continue;
      const back = linksFor(geo, other).links;
      ok([...back.also, ...back.down, ...back.up].some((b) => b.path === here.path), `${other.path} links back to ${here.path}`);
      checked++;
    }
  }
  ok(checked > 100, `${checked} relations checked`);
  ok(ALL_LEVELS.length === 8);
});
