/**
 * The gallery of alternative place maps: `mise run design:maps`. Renders the current design (the
 * baseline) and every alternative in `src/render-places-alt/` for a set of places, in light and
 * dark, and writes static files to `docs/design/maps/`: `index.html` (opens straight from disk),
 * `stats.json`, and per place an SVG (follows the page theme) and a light and a dark PNG.
 * Offline; reads only the built data in `data/`.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadOutlines, loadWards, openPostcodes } from "../src/node.ts";
import { neighbouringWards } from "../src/queries.ts";
import { placeAt, type Level } from "../src/places.ts";
import { placeMapFor } from "../src/place-maps.ts";
import { toPng } from "../src/png.ts";
import { ALTERNATIVES, altInputFor } from "../src/render-places-alt/index.ts";

const OUT = fileURLToPath(new URL("../docs/design/maps/", import.meta.url));

export const CASES: readonly Readonly<{ id: string; level: Level; code: string; label: string }>[] = [
  { id: "district-bn1", level: "district", code: "BN1", label: "Postcode district BN1, the dense case with nine sectors" },
  { id: "area-bn", level: "area", code: "BN", label: "Postcode area BN, 36 districts and 22,566 postcodes: the heaviest" },
  { id: "sector-bn1-1", level: "sector", code: "BN1 1", label: "Postcode sector BN1 1, 132 postcodes in 3 wards" },
  { id: "authority-brighton", level: "authority", code: "E06000043", label: "Local authority Brighton and Hove, its wards" },
  { id: "region-south-east", level: "region", code: "E12000008", label: "Region South East, 64 local authorities" },
  { id: "nation-england", level: "nation", code: "E92000001", label: "Nation England, 9 regions" },
  { id: "ward-hackney-wick", level: "ward", code: "E05009374", label: "Ward Hackney Wick, for contrast: wards keep their own map" },
];

/** The current design in the dark scheme: resvg ignores media queries, so unwrap the dark rules. */
const darkened = (svg: string) => svg.replace(/<style>@media \(prefers-color-scheme: dark\)\{(.*?)\}@supports.*<\/style>/s, "<style>$1</style>");

const median = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]!;
function timed<T>(run: () => T, times = 5): { value: T; ms: number } {
  run();
  const runs: number[] = [];
  let value!: T;
  for (let i = 0; i < times; i++) { const t = performance.now(); value = run(); runs.push(performance.now() - t); }
  return { value, ms: median(runs) };
}

type Cell = Readonly<{ id: string; name: string; summary: string; file?: string; bytes?: number; ms?: number; note?: string }>;

const geo = { wards: loadWards(), postcodes: openPostcodes(), outlines: loadOutlines() };
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const designs = [{ id: "current", name: "Current design", summary: "The maps in the draft pull request: shaded wards, dots coloured by sector, a key per bin." }, ...ALTERNATIVES.map(({ id, name, summary }) => ({ id, name, summary }))];
const results = CASES.map((c) => {
  mkdirSync(`${OUT}${c.id}`, { recursive: true });
  const place = placeAt(geo, c.level, c.code)!;
  const cells: Cell[] = [];
  const write = (design: (typeof designs)[number], svg: string, dark: string, ms: number) => {
    writeFileSync(`${OUT}${c.id}/${design.id}.svg`, svg);
    writeFileSync(`${OUT}${c.id}/${design.id}-light.png`, toPng(svg, 640));
    writeFileSync(`${OUT}${c.id}/${design.id}-dark.png`, toPng(dark, 640));
    cells.push({ ...design, file: `${c.id}/${design.id}`, bytes: Buffer.byteLength(svg), ms });
  };
  // The baseline.
  const base = c.level === "ward"
    ? timed(() => neighbouringWards(geo.wards, place.name, undefined, { svg: true }).svg ?? "")
    : timed(() => placeMapFor(geo, place)?.svg ?? "");
  write(designs[0]!, base.value, darkened(base.value), base.ms);
  // The alternatives (not for wards: they keep their map).
  for (const alt of ALTERNATIVES) {
    const design = designs.find((d) => d.id === alt.id)!;
    if (c.level === "ward") { cells.push({ ...design, note: "Wards keep their own map." }); continue; }
    const input = altInputFor(geo, place);
    if (input === undefined || alt.render(input, { scheme: "light" }) === undefined) { cells.push({ ...design, note: "Not applicable here: it needs postcodes, and this level has none to count." }); continue; }
    const run = timed(() => alt.render(altInputFor(geo, place)!, { scheme: "auto" })!);
    write(design, run.value, alt.render(input, { scheme: "dark" })!, run.ms);
    // Light for the PNG comes from the auto SVG (the light rules are the default).
  }
  return { ...c, cells };
});

writeFileSync(`${OUT}stats.json`, `${JSON.stringify(results.map((r) => ({ case: r.id, designs: r.cells.map((d) => ({ id: d.id, bytes: d.bytes ?? null, ms: d.ms === undefined ? null : Math.round(d.ms * 10) / 10 })) })), null, 2)}\n`);

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const kb = (bytes: number) => `${(bytes / 1024).toFixed(0)} KB`;
const cell = (c: Cell, scheme: "light" | "dark") => c.file === undefined
  ? `<figure class="na"><p>${esc(c.note ?? "")}</p><figcaption>${esc(c.name)}</figcaption></figure>`
  : `<figure><a href="${c.file}.svg"><img src="${c.file}-${scheme}.png" width="400" height="400" loading="lazy" alt="${esc(`${c.name}, ${scheme} scheme`)}"></a><figcaption><b>${esc(c.name)}</b> — ${scheme}<br>${kb(c.bytes!)} SVG, ${c.ms!.toFixed(0)} ms</figcaption></figure>`;

writeFileSync(`${OUT}index.html`, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Place maps: alternative designs</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;margin:0 auto;max-width:2200px;padding:1rem 1.5rem 4rem;color:#00211e;background:#fff}
h1{margin:.2em 0}h2{margin:2.5em 0 .2em;border-top:2px solid #00211e;padding-top:.6em}
.row{display:grid;grid-template-columns:repeat(${designs.length},minmax(230px,1fr));gap:.75rem;margin:.5rem 0}
figure{margin:0}figure img{width:100%;height:auto;display:block;border:1px solid #c9e9ef}
figcaption{font-size:.8rem;color:#426566;margin-top:.2rem}
.na{border:1px dashed #9ab;padding:1rem;min-height:8rem;color:#426566}
.d{display:grid;grid-template-columns:repeat(${designs.length},minmax(230px,1fr));gap:.75rem}
.d p{margin:0;font-size:.85rem}
.scroll{overflow-x:auto}
</style></head><body>
<h1>Place maps: alternative designs</h1>
<p>Proposals for <a href="https://github.com/mxdvl/whereabouts/pull/38">pull request 38</a> (issue <a href="https://github.com/mxdvl/whereabouts/issues/37">37</a>). None is the default: the human chooses. Click a map for its SVG, which follows the page theme. Read <a href="README.md">README.md</a> for what each is good and bad at, and the recommendation. Regenerate with <code>mise run design:maps</code>.</p>
<div class="scroll"><div class="d">${designs.map((d) => `<p><b>${esc(d.name)}</b><br>${esc(d.summary)}</p>`).join("")}</div>
${results.map((r) => `<h2 id="${r.id}">${esc(r.label)}</h2>
<div class="row">${r.cells.map((c) => cell(c, "light")).join("")}</div>
<div class="row">${r.cells.map((c) => cell(c, "dark")).join("")}</div>`).join("\n")}
</div></body></html>
`);
console.log(`Wrote ${OUT}`);
for (const r of results) console.log(r.id.padEnd(22), r.cells.map((c) => `${c.id}:${c.bytes === undefined ? "-" : `${kb(c.bytes)}/${c.ms!.toFixed(0)}ms`}`).join("  "));
