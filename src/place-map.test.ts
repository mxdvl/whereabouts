/** The place map (GitHub issue 37, pull request 38): identity markers, circle and pill, list and map agreeing, no overlap, contrast. Real data, offline. */
import { equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import { handle } from "./http.ts";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, postalCodes, type Level } from "./places.ts";
import { indexMap, placeMapFor } from "./place-maps.ts";
import { altInputFor, renderPlaceMap } from "./place-map/index.ts";
import { areaLetters, markerLabel, markerWidth } from "./place-map/identity.ts";
import { COLOURS, EXTENT_TRIM, contrast, extentOf, markerShape, placeMarkers, type Taken } from "./place-map/kit.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const at = (level: Level, code: string) => placeAt(geo, level, code)!;
const get = async (path: string) => (await handle(new Request(`https://example.test${path}`, { headers: { accept: "text/html" } }), geo)).text();

const label = (level: Level, code: string) => markerLabel({ level, code }, 99);

test("a district's marker is its code without the area letters, in every real shape", () => {
  for (const [code, expected] of [["BN1", "1"], ["BN41", "41"], ["BN99", "99"], ["EC1A", "1A"], ["EC4Y", "4Y"], ["E1", "1"], ["E98", "98"], ["SW1A", "1A"], ["WC1X", "1X"], ["W1A", "1A"], ["CF10", "10"]] as const) {
    equal(label("district", code), expected, code);
  }
  equal(label("sector", "BN1 1"), "1");
  equal(label("sector", "BN1 9"), "9");
  equal(label("sector", "EC1A 1"), "1");
  equal(label("area", "BN"), "BN");
  equal(label("area", "EC"), "EC");
  // Without a code the marker is the place in the list.
  for (const level of ["nation", "region", "authority", "ward"] as const) equal(markerLabel({ level, code: "E0123" }, 7), "7");
});

test("on real data every district's marker is its code minus the area, and is unique within its area", () => {
  for (const area of geo.postcodes.areas) {
    const districts = [...postalCodes(geo, area).districts.keys()];
    const labels = districts.map((d) => label("district", d));
    equal(new Set(labels).size, districts.length, `${area}: two districts share a marker`);
    for (const [i, d] of districts.entries()) {
      equal(`${area}${labels[i]}`, d, `${d}`);
      ok(/^\d+[A-Z]?$/.test(labels[i]!), `${d} gives "${labels[i]}"`);
    }
    const sectors = [...postalCodes(geo, area).sectors.keys()];
    for (const s of sectors) ok(/^\d$/.test(label("sector", s)), `${s}`);
  }
  equal(areaLetters("EC1A"), "EC");
});

test("one character is a circle, more is a pill as high as the circle and as wide as its text", () => {
  const circle = markerShape("1", 50, 50), pill = markerShape("1A", 50, 50), wide = markerShape("BN", 50, 50), widest = markerShape("EC1A", 50, 50);
  ok(circle.includes("<circle") && !circle.includes("<rect"));
  for (const shape of [pill, wide, widest]) ok(shape.includes("<rect") && !shape.includes("<circle"));
  const height = (s: string) => Number(/height="([\d.]+)"/.exec(s)![1]);
  equal(height(pill), 18);
  equal(height(widest), 18);
  equal(Number(/r="([\d.]+)"/.exec(circle)![1]) * 2, 18, "the circle is as high as the pill");
  ok(markerWidth("1") === 18 && markerWidth("1A") > 18 && markerWidth("99") > 18);
  ok(markerWidth("EC1A") > markerWidth("1A") && markerWidth("1A") > markerWidth("1"), "a pill grows with its text");
  ok(markerWidth("1A", 8) < markerWidth("1A", 9));
  equal(markerShape("1A", 50, 50).match(/class="nt"/g)?.length, 1);
});

test("the marker's text is the page's background on its ink, with AA contrast in both schemes, and no hue carries meaning", () => {
  for (const scheme of ["light", "dark"] as const) {
    const c = COLOURS[scheme];
    ok(contrast(c.bg, c.ink) >= 7, `${scheme}: marker text on its fill`);
    ok(contrast(c.ink, c.bg) >= 7, `${scheme}: ink on background`);
    ok(contrast(c.muted, c.bg) >= 4.5, `${scheme}: muted text`);
    ok(contrast(c.line, c.bg) >= 3, `${scheme}: boundary lines (WCAG 1.4.11)`);
  }
  const svg = renderPlaceMap(altInputFor(geo, at("area", "BN"))!, { scheme: "light" });
  ok(svg.includes(".mk{fill:") && svg.includes(".nt{fill:"));
});

/** Every marker on a map: its link target, text and the box it covers. */
function markers(svg: string) {
  return [...svg.matchAll(/<a href="([^"]*)" aria-label="([^"]*)">(?:<title>[^<]*<\/title>)?(<(?:circle|rect) class="mk"[^>]*\/>)<text class="nt"[^>]*>([^<]*)<\/text><\/a>/g)].map((m) => {
    const attr = (name: string) => Number(new RegExp(`\\b${name}="([\\d.]+)"`).exec(m[3]!)![1]);
    const box = m[3]!.startsWith("<circle")
      ? { left: attr("cx") - attr("r"), right: attr("cx") + attr("r"), top: attr("cy") - attr("r"), bottom: attr("cy") + attr("r") }
      : { left: attr("x"), right: attr("x") + attr("width"), top: attr("y"), bottom: attr("y") + attr("height") };
    return { href: m[1]!, name: m[2]!, shape: m[3]!.startsWith("<circle") ? "circle" : "pill", text: m[4]!, box };
  });
}

test("a marker is a link to its place named for assistive technology, circle or pill by its label", () => {
  const bn = markers(placeMapFor(geo, at("area", "BN"), { embedded: true })!.svg);
  const one = bn.find((m) => m.href === "/districts/BN1")!;
  equal(one.text, "1");
  equal(one.shape, "circle");
  equal(one.name, "BN1, 1,578 postcodes");
  const forty = bn.find((m) => m.href === "/districts/BN41")!;
  equal(forty.text, "41");
  equal(forty.shape, "pill");
  const ec = markers(placeMapFor(geo, at("area", "EC"), { embedded: true })!.svg);
  const first = ec.find((m) => m.href === "/districts/EC1A")!;
  equal(first.text, "1A");
  equal(first.shape, "pill");
  equal(ec.find((m) => m.href === "/districts/EC4Y")?.text, "4Y");
  ok(!ec.some((m) => m.text !== (m.href.split("/")[2]!).slice(2)), "every EC marker is the code after EC");
  const e = markers(placeMapFor(geo, at("area", "E"), { embedded: true })!.svg);
  for (const [code, text] of [["E1", "1"], ["E98", "98"]] as const) { const m = e.find((x) => x.href === `/districts/${code}`); if (m !== undefined) equal(m.text, text); }
  ok(e.some((m) => m.href === "/districts/E1"), "E1 is on the map");
  const sw = markers(placeMapFor(geo, at("area", "SW"), { embedded: true })!.svg);
  equal(sw.find((m) => m.href === "/districts/SW1A")?.text, "1A");
  const sectors = markers(placeMapFor(geo, at("district", "BN1"), { embedded: true })!.svg);
  equal(sectors.find((m) => m.href === "/sectors/BN1-9")?.text, "9");
  ok(sectors.every((m) => m.shape === "circle"), "a sector is one digit, so a circle");
  const areas = markers(indexMap(geo, "areas", { embedded: true })!.svg);
  equal(areas.find((m) => m.href === "/areas/BN")?.text, "BN");
  ok(areas.every((m) => m.shape === (m.text.length === 1 ? "circle" : "pill")), "an area's code is a pill, or a circle for a single letter such as E");
  equal(areas.find((m) => m.href === "/areas/E")?.shape, "circle");
});

test("the page's list and the map carry the same marker for every place", async () => {
  const cases: readonly (readonly [string, Level, string])[] = [
    ["/areas/BN", "area", "BN"], ["/areas/EC", "area", "EC"], ["/areas/E", "area", "E"], ["/districts/BN1", "district", "BN1"], ["/districts/EC1A", "district", "EC1A"],
  ];
  for (const [path, level, code] of cases) {
    const body = await get(path);
    const onPage = new Map([...body.matchAll(/<li><span class="mk" aria-hidden="true">([^<]*)<\/span> <a href="([^"]*)"/g)].map((m) => [m[2]!, m[1]!]));
    ok(onPage.size > 1, `${path}: a marked list`);
    const onMap = new Map(markers(placeMapFor(geo, at(level, code), { embedded: true })!.svg).map((m) => [m.href, m.text]));
    ok(onMap.size > 1, `${path}: markers`);
    for (const [href, text] of onMap) equal(onPage.get(href), text, `${path}: ${href}`);
    // The list is still an ordered list, and only the list the map marks has markers.
    ok(/<ol class="marked">/.test(body));
  }
  for (const index of ["/areas"]) {
    const body = await get(index);
    const onPage = new Map([...body.matchAll(/<li><span class="mk" aria-hidden="true">([^<]*)<\/span> <a href="([^"]*)"/g)].map((m) => [m[2]!, m[1]!]));
    const onMap = new Map(markers(indexMap(geo, index === "/areas" ? "areas" : "nations", { embedded: true })!.svg).map((m) => [m.href, m.text]));
    for (const [href, text] of onMap) equal(onPage.get(href), text, `${index}: ${href}`);
    ok(onMap.size >= 2);
  }
});

test("no two markers overlap, even in the crowded cases, and every moved one has a leader to its true position", () => {
  for (const [level, code] of [["area", "BN"], ["area", "E"], ["area", "EC"], ["area", "SW"], ["area", "B"], ["district", "BN1"], ["district", "E1"]] as const) {
    for (const embedded of [true, false]) {
      const svg = placeMapFor(geo, at(level, code), { embedded })!.svg;
      const all = markers(svg);
      ok(all.length > 1, `${code}`);
      for (const [i, a] of all.entries()) {
        for (const b of all.slice(i + 1)) ok(a.box.right <= b.box.left || b.box.right <= a.box.left || a.box.bottom <= b.box.top || b.box.bottom <= a.box.top, `${code}: ${a.name} overlaps ${b.name}`);
        ok(a.box.left >= 24 && a.box.right <= 776 && a.box.top >= 24 && a.box.bottom <= 780, `${code}: ${a.name} is on the canvas`);
      }
    }
  }
  const bn = placeMapFor(geo, at("area", "BN"), { embedded: true })!.svg;
  ok(bn.includes('class="ln"'), "BN has leaders");
  equal(markers(bn).length + (/Markers? [^.]* outside the view/.exec(bn)?.[0].split(",").length ?? 0), 36, "all 36 districts are drawn or named as outside");
});

test("placing markers is deterministic, keeps an unobstructed marker at its true position and nudges the rest by the shortest way", () => {
  const frame = { left: 0, top: 0, right: 400, bottom: 400 };
  const spots = Array.from({ length: 12 }, (_, i) => ({ index: i, label: i % 2 === 0 ? String(i) : `${i}A`, x: 200 + (i % 3), y: 200 + (i % 2) }));
  const run = () => placeMarkers(spots, { frame, taken: [] as Taken });
  const [first, ...rest] = run();
  equal(JSON.stringify(run()), JSON.stringify([first, ...rest]));
  ok(first!.moved === false && first!.x === 200);
  equal(rest.length, 11);
  ok(rest.every((m) => m.moved && Math.hypot(m.x - m.ax, m.y - m.ay) < 90));
});

test("the key is one sentence when markers carry codes", () => {
  const embedded = placeMapFor(geo, at("area", "BN"), { embedded: true })!.svg, standalone = placeMapFor(geo, at("area", "BN"))!.svg;
  ok(embedded.includes("Markers show the part of the code after BN"));
  ok(standalone.includes("Markers show the part of the code after BN"));
  ok(placeMapFor(geo, at("district", "BN1"))!.svg.includes("Markers show the part of the code after BN1"));
  ok(!/<text class="k"[^>]*>BN\d+</.test(standalone), "no numbered key block for codes");
});

test("the view keeps the central 97% of postcodes and says how many fall outside", () => {
  equal(EXTENT_TRIM, 0.015);
  const input = altInputFor(geo, at("district", "BN1"))!;
  const { outside } = extentOf(input);
  ok(outside > 0 && outside < input.points.length * 0.05, `${outside} outside`);
  ok(renderPlaceMap(input, { scheme: "light" }).includes(`${outside} of ${input.points.length.toLocaleString("en-GB")} postcodes lie outside it`));
});

test("postcodes are tiny dots in one path: unlabelled, and no postcode is a link", () => {
  const svg = placeMapFor(geo, at("sector", "BN1 1"), { embedded: true })!.svg;
  ok(!svg.includes("/postcodes/"));
  equal((svg.match(/<path class="ink"/g) ?? []).length, 1);
  ok(!/BN1 1[A-Z]{2}/.test(svg.replaceAll(/<desc[\s\S]*?<\/desc>/g, "")));
});

test("light and dark differ only in the stylesheet, and any scheme is the same bytes twice", () => {
  const input = altInputFor(geo, at("district", "BN1"))!;
  const light = renderPlaceMap(input, { scheme: "light" }), dark = renderPlaceMap(input, { scheme: "dark" });
  notEqual(light, dark);
  equal(light.replace(/<style>.*?<\/style>/s, ""), dark.replace(/<style>.*?<\/style>/s, ""));
  equal(renderPlaceMap(input), renderPlaceMap(input));
  ok(renderPlaceMap(input).includes("prefers-color-scheme: dark") && !dark.includes("prefers-color-scheme"));
});

/** The names printed on a map. */
const names = (svg: string) => [...svg.matchAll(/<text class="t"[^>]*>(.*?)<\/text>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());

test("wards, authorities, regions and nations are named on their maps, not numbered, and the names are not marked", () => {
  for (const [level, code, some] of [["region", "E12000008", "Brighton and Hove"], ["authority", "E06000043", ""], ["nation", "W92000004", ""], ["sector", "BN1 1", ""]] as const) {
    const svg = placeMapFor(geo, at(level, code), { embedded: true })!.svg;
    const printed = names(svg);
    ok(printed.length >= 2, `${code}: names`);
    ok(!svg.includes('class="mk"'), `${code}: no markers`);
    if (some !== "") ok(printed.some((x) => x.includes(some.split(" ")[0]!)), `${code}: ${some}`);
    ok(new Set(printed).size === printed.length, `${code}: each name once`);
  }
  ok(names(indexMap(geo, "nations", { embedded: true })!.svg).join(",") === "England,Wales");
});

test("names never overlap each other, stay on the canvas and are the same on every run", () => {
  for (const [level, code] of [["authority", "E06000043"], ["authority", "E09000012"], ["region", "E12000008"], ["sector", "BN1 1"]] as const) {
    const a = placeMapFor(geo, at(level, code), { embedded: true })!.svg;
    equal(placeMapFor(geo, at(level, code), { embedded: true })!.svg, a);
    const boxes = [...a.matchAll(/<text class="t" x="([\d.]+)" y="([\d.]+)"[^>]*>(.*?)<\/text>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), lines: m[3]!.split("<tspan").length - 1, w: Math.max(...[...m[3]!.matchAll(/>([^<]+)</g)].map((t) => t[1]!.length)) * 13 * 0.5 }));
    for (const [i, b] of boxes.entries()) {
      ok(b.x - b.w / 2 >= 20 && b.x + b.w / 2 <= 780, `${code}: on the canvas`);
      for (const c of boxes.slice(i + 1)) ok(Math.abs(b.x - c.x) * 2 >= (b.w + c.w) * 0.8 || Math.abs(b.y - c.y) >= 12, `${code}: names overlap`);
    }
  }
});
