/**
 * The link graph, on real data and offline: crawl the HTML from `/`, check every
 * internal link, that every kind of page is a few clicks from the start, that
 * relations are mutual, and that HTML and JSON offer the same links.
 */
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { allLinks, ancestors, linksFor, LEVELS, levelOfPath, placeAt, PLURAL_OF, type Link, type Place } from "./places.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const HTML = { accept: "text/html" };
const JSON_ = { accept: "application/json" };
const get = (path: string, headers: Record<string, string>) => handle(new Request(`https://example.test${path}`, { headers }), geo);

const SEEDS = [
  "/administrative/E05009374", // Hackney Wick
  "/administrative/E09000012", // Hackney
  "/postal/e9",
  "/postal/e9-5",
  "/postal/e15-2gw",
  "/postal/cf10-3ae", // Wales
  "/administrative/E05011090", // Bryher: an island, no neighbours
  "/administrative/E05011091", // St Agnes: an island with no postcodes
  "/administrative/E12000007",
  "/administrative/W92000004",
  "/postal/e",
];
const MAX_PAGES = 500;
/** A sector lists hundreds of postcodes and an area dozens of districts: follow only a sample of each kind per page. */
const SAMPLE = 4;
const MAX_CLICKS = 6;

const kind = (path: string): string => {
  if (path === "/") return "home";
  const [, section, param] = path.split("/");
  const level = param === undefined ? undefined : levelOfPath(section!, param);
  return level === undefined ? `${path.slice(1)} index` : PLURAL_OF[level];
};

/** Does this path name a page that exists? Cheap, for links we do not fetch. */
function exists(path: string): boolean {
  const [, section, param] = path.split("/");
  if (path === "/") return true;
  if (param === undefined) return section === "postal" || section === "administrative";
  const level = levelOfPath(section!, decodeURIComponent(param));
  const here = level === undefined ? undefined : placeAt(geo, level, decodeURIComponent(param).replaceAll("-", " "));
  return here?.path === path;
}

/** The place a seed path names. */
const seed = (path: string): Place => {
  const [, section, param] = path.split("/");
  return placeAt(geo, levelOfPath(section!, param!)!, param!.replaceAll("-", " "))!;
};

const hrefs = (body: string): string[] => [...body.matchAll(/ href="([^"]*)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&")).filter((h) => h.startsWith("/") && !h.startsWith("/search") && !h.startsWith("/fonts"));

/** The page's `<dl>` as label/value rows; values keep their markup. */
const rows = (body: string): { label: string; value: string }[] => {
  const dl = /<dl>([\s\S]*?)<\/dl>/.exec(body)?.[1] ?? "";
  return [...dl.matchAll(/<dt>([\s\S]*?)<\/dt><dd>([\s\S]*?)<\/dd>/g)].map((m) => ({ label: m[1]!, value: m[2]! }));
};
const LEVEL_LABELS = ["Nation", "Region", "Local authority", "Ward", "Postcode area", "Postcode district", "Postcode sector"];
/** Own facts that are not places: the page's own code, a Welsh name, a count, a location row links out. */
const FACTS = new Set(["Code", "Welsh name", "Postcodes"]);
const headings = (body: string): string[] => [...body.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, "").trim());
const fromJson = (page: any): Set<string> =>
  new Set([...Object.values(page.links.parents as Record<string, Link>), ...Object.values(page.links.contains as Record<string, Link[]>).flat(), ...Object.values(page.links.neighbours as Record<string, Link[]>).flat()].map((l) => l.path));

type Visited = { path: string; depth: number; links: string[] };

test("crawl from /: every link resolves, named relations, linked details, HTML and JSON agree", async () => {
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

    // Postal outlines are not downloaded yet, so postal pages deliberately have no interim map.
    if (path !== "/") {
      const svgs = body.match(/<svg role="img" aria-label="[^"]+"[\s\S]*?<\/svg>/g) ?? [];
      const postalMap = ["postal index", "areas", "districts", "sectors"].includes(kind(path));
      equal(svgs.length, postalMap ? 0 : 1, `${path} has the expected map`);
      for (const svg of svgs) for (const href of hrefs(svg)) ok(exists(href), `${path}: map link ${href} resolves`);
    }

    // No page is generic or has a breadcrumb; the header links home.
    for (const heading of headings(body)) ok(!/^(also|other|more|related)$/i.test(heading), `${path}: generic heading "${heading}"`);
    ok(!/<nav[^>]*breadcrumb/i.test(body), `${path} has no breadcrumb nav`);
    ok(links.includes("/") || path === "/", `${path} links to /`);
    ok(body.includes('href="/"'), `${path} header links to /`);
    if (path !== "/") {
      const table = rows(body);
      // Every details value that names a place or code is a link; only plain facts are not.
      for (const { label, value } of table) {
        if (FACTS.has(label)) continue;
        ok(/<a href="[^"]+">/.test(value), `${path}: row ${label} is a link`);
        ok(label === "Elsewhere" || label === "Location" || LEVEL_LABELS.includes(label), `${path}: row label ${label} names a level`);
      }
      // Parent rows run largest first, and each is a link to a real page.
      const parents = table.filter((r) => LEVEL_LABELS.includes(r.label));
      const order = parents.map((r) => LEVEL_LABELS.indexOf(r.label));
      deepEqual(order, order.toSorted((x, y) => x - y), `${path} rows are largest first`);
      for (const r of parents) ok(exists(hrefs(r.value)[0]!), `${path}: ${r.label} link exists`);
      // Following the nearest parent row climbs to a nation (administrative pages) or a postcode area (postal pages).
      const postal = ["areas", "districts", "sectors"].includes(kind(path)) || kind(path) === "postcodes";
      const ladder = postal ? ["Postcode area", "Postcode district", "Postcode sector"] : ["Nation", "Region", "Local authority"];
      let current = path;
      for (let steps = 0; steps < 8; steps++) {
        const up = rows(current === path ? body : await (await get(current, HTML)).text()).filter((r) => ladder.includes(r.label)).at(-1);
        if (up === undefined) break;
        current = hrefs(up.value)[0]!;
      }
      if (!["administrative index", "postal index"].includes(kind(path)) && kind(path) !== "nations" && kind(path) !== "areas") ok(current.startsWith(postal ? "/postal/" : "/administrative/"), `${path} climbs to ${postal ? "an area" : "a nation"}, not ${current}`);
      // A nested cross-slice tree may repeat ancestor links from the details table.
    }

    // The same page as JSON offers the same links.
    if (path !== "/") {
      const json = (await (await get(path, JSON_)).json()) as any;
      equal(json.path, path.split("?")[0]);
      const shown = fromJson(json);
      const chrome = new Set(["/", "/postal", "/administrative"]);
      const inHtml = new Set(links.filter((l) => l !== path && !chrome.has(l)));
      const inJson = new Set([...shown].filter((l) => l !== path && !chrome.has(l)));
      for (const l of inJson) ok(inHtml.has(l), `${path}: JSON link ${l} is also in the HTML`);
      // Cross-slice ladder descendants are deliberately richer than the direct JSON relations.
      const extra = [...inHtml].filter((l) => !inJson.has(l));
      ok(extra.every(exists), `${path}: HTML-only link does not resolve: ${extra.slice(0, 3)}`);
      ok(!("breadcrumb" in json) && !("also" in json.links) && !("other" in json.links), `${path} JSON has only parents, contains, neighbours`);
      deepEqual(Object.keys(json.links).toSorted(), ["contains", "neighbours", "parents"]);
    }

    for (const sub of sample(links, path)) {
      if (!seen.has(sub) && exists(sub)) queue.push({ path: sub, depth: depth + 1 });
      if (!exists(sub)) unfetched.add(sub);
    }
    for (const l of links) if (!exists(l)) unfetched.add(l);
  }

  equal(unfetched.size, 0, `links to nothing: ${[...unfetched].slice(0, 5)}`);
  const kinds = new Set([...seen.keys()].map(kind));
  for (const wanted of ["home", "administrative index", "postal index", "nations", "regions", "authorities", "wards", "areas", "districts", "sectors", "postcodes"]) {
    ok(kinds.has(wanted), `crawl reached a ${wanted} page`);
  }
  console.log(`crawled ${seen.size} pages, ${[...seen.values()].reduce((n, v) => n + v.links.length, 0)} links, kinds: ${[...kinds].join(", ")}`);
});

/** At most SAMPLE links per kind of page, but always the seeds. */
function sample(links: readonly string[], from: string): string[] {
  const counts = new Map<string, number>();
  return links.filter((l) => {
    if (l === from || SEEDS.includes(l)) return true;
    const k = kind(l);
    counts.set(k, (counts.get(k) ?? 0) + 1);
    return counts.get(k)! <= SAMPLE;
  });
}

test("headings never hold a parenthesised number and lists of places are numbered", async () => {
  const pages = ["/", "/postal", "/administrative", ...SEEDS, "/search?q=BN", "/search?q=Hackney", "/search?q=Abbey"];
  let lists = 0;
  for (const path of pages) {
    const body = await (await get(path, HTML)).text();
    for (const heading of headings(body)) ok(!/\(\s*[\d,.]+\s*\)/.test(heading), `${path}: heading "${heading}"`);
    const main = body.slice(body.indexOf("<main"), body.indexOf("</main>"));
    // A list of places (every item a link to a page) is an <ol>, so the numbering is the count.
    for (const [, items] of main.matchAll(/<ul>([\s\S]*?)<\/ul>/g)) {
      const places = [...items!.matchAll(/<li>([\s\S]*?)<\/li>/g)].filter((m) => /^<a href="\/(administrative|postal)\//.test(m[1]!));
      if (path === "/") continue; // the landing page's examples are prose
      equal(places.length, 0, `${path}: a list of places must be an <ol>`);
    }
    lists += (main.match(/<ol>/g) ?? []).length;
  }
  ok(lists > 0, `${lists} numbered lists checked`);
});

test("every kind of page is within six clicks of /, along real links", async () => {
  const targets = SEEDS.map((path) => ({ path, place: seed(path) }));
  let longest = 0;
  for (const { path, place } of targets) {
    // The click path: Home, the hierarchy's index if any, then each ancestor, then the page.
    const chain = [...ancestors(geo, place).map((p) => p.path), place.path];
    const start = place.level === "area" || place.level === "district" || place.level === "sector" || place.level === "postcode" ? ["/", "/postal"] : ["/", "/administrative"];
    const route = [...start, ...chain.filter((p) => !start.includes(p))];
    // England and Wales are on /administrative; the first ancestor of a ward is its nation.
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

const ALL_LEVELS = LEVELS;

test("relations are symmetric", () => {
  const places: Place[] = SEEDS.map(seed);
  places.push(placeAt(geo, "authority", "E06000053")!, placeAt(geo, "nation", "E92000001")!, placeAt(geo, "district", "CF10")!);
  let checked = 0;
  for (const here of places) {
    const { links } = linksFor(geo, here);
    for (const child of Object.values(links.contains).flat()) {
      const back = linksFor(geo, child).links;
      const pair = new Set([here.level, child.level]);
      const mutual = (pair.has("ward") && (pair.has("sector") || pair.has("district"))) || (pair.has("district") && pair.has("authority"));
      if (back.parents[here.level] !== undefined) equal(back.parents[here.level]!.path, here.path, `${child.path} has ${here.path} above it`);
      else if (mutual) ok(allLinks(back).some((b) => b.path === here.path), `${child.path} links back to ${here.path}`);
      checked++;
    }
    for (const parent of Object.values(links.parents)) {
      const lists = Object.values(linksFor(geo, parent).links.contains).flat();
      // A sector shows only the first postcodes, so a postcode may be absent from a capped list.
      const direct = (parent.level === "authority" && here.level === "ward") || (parent.level === "region" && here.level === "authority") || (parent.level === "district" && here.level === "sector") || (parent.level === "area" && here.level === "district");
      ok(!direct || lists.some((d) => d.path === here.path), `${parent.path} lists ${here.path}`);
      checked++;
    }
    for (const next of Object.values(links.neighbours).flat()) {
      ok(Object.values(linksFor(geo, next).links.neighbours).flat().some((a) => a.path === here.path), `${next.path} is next to ${here.path}`);
      checked++;
    }
  }
  ok(checked > 100, `${checked} relations checked`);
  ok(ALL_LEVELS.length === 8);
});
