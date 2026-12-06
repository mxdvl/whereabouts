/** The alternative place maps (proposals, none the default): contrast, determinism, links, UI rules, size. Real data, offline. */
import { equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import { loadOutlines, loadWards, openPostcodes } from "./node.ts";
import { placeAt, type Level } from "./places.ts";
import { ALTERNATIVES, altInputFor } from "./render-places-alt/index.ts";
import { COLOURS, contrast, extentOf } from "./render-places-alt/kit.ts";

const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
const CASES: readonly (readonly [Level, string])[] = [["district", "BN1"], ["area", "BN"], ["sector", "BN1 1"], ["authority", "E06000043"], ["region", "E12000008"], ["nation", "E92000001"], ["nation", "W92000004"]];
const PLURAL = { nations: "nation", regions: "region", authorities: "authority", wards: "ward", areas: "area", districts: "district", sectors: "sector", postcodes: "postcode" } as const;

test("text and lines have the contrast to read in both schemes", () => {
  for (const scheme of ["light", "dark"] as const) {
    const c = COLOURS[scheme];
    ok(contrast(c.ink, c.bg) >= 7, `${scheme}: ink on background`);
    ok(contrast(c.muted, c.bg) >= 4.5, `${scheme}: muted text on background (WCAG AA)`);
    ok(contrast(c.bg, c.ink) >= 7, `${scheme}: marker numbers on their discs`);
    ok(contrast(c.line, c.bg) >= 3, `${scheme}: boundary lines on background (WCAG 1.4.11)`);
    ok(contrast(c.cells[0]!, c.bg) >= 1.8, `${scheme}: the faintest cell still shows against the background`);
    ok(contrast(c.cells[5]!, c.bg) >= 6, `${scheme}: the strongest cell stands out`);
    c.cells.slice(1).forEach((hex, i) => ok(contrast(hex, c.cells[i]!) >= 1.15, `${scheme}: density step ${i + 1} differs from the one before`));
    for (const soft of c.soft) ok(contrast(c.ink, soft) >= 4.5, `${scheme}: dots and names read on every ward shade`);
  }
});

test("every alternative is deterministic, a single svg, with a name, a description and no parenthesised numbers", () => {
  for (const [level, code] of CASES) {
    const input = altInputFor(geo, placeAt(geo, level, code)!)!;
    for (const alt of ALTERNATIVES) {
      for (const options of [{ scheme: "auto" }, { scheme: "dark", embedded: true }] as const) {
        const svg = alt.render(input, options);
        if (svg === undefined) { ok(input.points.length === 0 && (alt.id === "b" || alt.id === "ba"), `${alt.id} ${code}: only the density grid needs postcodes`); continue; }
        equal(svg, alt.render(input, options), `${alt.id} ${code} is the same bytes twice`);
        equal((svg.match(/<svg /g) ?? []).length, 1);
        ok(svg.includes('<title id="mt">Map of ') && svg.includes('<desc id="md">'), `${alt.id} ${code}: name and description`);
        ok(svg.length < 180_000, `${alt.id} ${code}: ${svg.length} bytes`);
        const text = [...svg.matchAll(/<(?:text|title|desc)\b[^>]*>([\s\S]*?)<\/(?:text|title|desc)>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, "")).join("\n");
        ok(!/\(\s*\d[\d,.]*\s*[^)]*\)/.test(text), `${alt.id} ${code}: parenthesised number in ${text.match(/.{20}\(\s*\d.{20}/)?.[0]}`);
        if (options.scheme === "dark") ok(!svg.includes("prefers-color-scheme"), "a fixed scheme has no media query");
        else ok(svg.includes("prefers-color-scheme: dark"));
      }
    }
  }
});

test("the light and dark versions differ only in the stylesheet", () => {
  const input = altInputFor(geo, placeAt(geo, "district", "BN1")!)!;
  for (const alt of ALTERNATIVES) {
    const light = alt.render(input, { scheme: "light" })!, dark = alt.render(input, { scheme: "dark" })!;
    notEqual(light, dark);
    equal(light.replace(/<style>.*?<\/style>/s, ""), dark.replace(/<style>.*?<\/style>/s, ""), alt.id);
  }
});

test("every place on every alternative is a link to a page that exists", () => {
  for (const [level, code] of CASES) {
    const input = altInputFor(geo, placeAt(geo, level, code)!)!;
    for (const alt of ALTERNATIVES) {
      const svg = alt.render(input, { scheme: "light" });
      if (svg === undefined) continue;
      const hrefs = [...svg.matchAll(/<a href="([^"]*)" aria-label="([^"]*)">/g)].map((m) => m[1]!);
      ok(hrefs.length > 1, `${alt.id} ${code} has links`);
      for (const href of new Set(hrefs)) {
        const [, section, param] = href.split("/");
        equal(placeAt(geo, PLURAL[section as keyof typeof PLURAL], decodeURIComponent(param!))?.path, href, `${alt.id} ${code}: ${href}`);
      }
      // Every item of the numbered list is on the map or said to be outside it.
      if (["b", "d"].includes(alt.id)) continue;
      for (const item of input.items) {
        if (!hrefs.includes(item.href)) ok(/(is|are) outside the view|Too many to show/.test(svg), `${alt.id} ${code}: ${item.href} is neither linked nor excused`);
      }
    }
  }
});

test("the view leaves a few stray postcodes out and says how many", () => {
  const input = altInputFor(geo, placeAt(geo, "district", "BN1")!)!;
  const { outside } = extentOf(input);
  ok(outside > 0 && outside < input.points.length * 0.05, `${outside} outside`);
  for (const alt of ALTERNATIVES) ok(new RegExp(`${outside} of ${input.points.length.toLocaleString("en-GB")} postcodes lie outside it`).test(alt.render(input, { scheme: "light" })!), alt.id);
});
