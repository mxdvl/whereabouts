/**
 * The place map of any place (index, nation, region, authority, ward, postal): its real boundaries as
 * quiet links, each named over its own area (`names.ts`). Every level of a map is drawn from one topology at
 * one tier (`model.ts`), so the selected boundary is the outer edge of its children and coincides with its
 * parent's. Geometry runs to the edge of the canvas; names and the scale bar keep a margin.
 *
 * Two ways to draw a shape, chosen by `options.sprites`:
 * - with sprites (every page, `pipeline/site.ts`): a `<use>` of the shape in a shared sprite file, so a page holds no geometry;
 * - without (the standalone map, `scripts/design-maps.ts` and the tests): the shape's own `<path>`, one self-contained SVG.
 * Both go through `shapeOf` below and carry the same classes, so the style (`map-style.ts`) is one.
 */
import { escape } from "../render.ts";
import { area, CANVAS, extentOf, layoutOf, link, makeView, pad, pathIn, polygonBox, project, shell, spotOf, textAt, countText, type Options } from "./kit.ts";
import { clipPolygons, type Polygon } from "./draw.ts";
import type { AltInput, ShapeId } from "./model.ts";
import { contains, labelMarkup, placeName, type Candidate, type Label, type Taken, type Tone } from "./names.ts";

export type { Options };
export type { AltInput } from "./model.ts";
export { altInputFor, indexInputFor, wardInputFor } from "./model.ts";

export function renderPlaceMap(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const view = makeView(extentOf(input), frame, layout.clip);
  const { selected } = input;
  const d = (polys: readonly Polygon[]) => pathIn(polys);
  const { sprites } = options;
  const onCanvas = (polys: readonly Polygon[]) => {
    const box = polygonBox(polys), c = pad(CANVAS, 30);
    return box.right >= c.left && box.left <= c.right && box.bottom >= c.top && box.top <= c.bottom;
  };
  /** A shape: a `<use>` of its sprite when pages share sprites, else its own `<path>`. `width` is the line width in px. */
  const shapeOf = (shape: ShapeId | undefined, polys: readonly Polygon[], cls: string, width: number | undefined, extra = ""): string => {
    if (sprites === undefined) return `<path d="${d(polys)}" class="${cls}"${width === undefined ? "" : ` stroke-width="${width}" stroke-linejoin="round"`}${extra} fill-rule="evenodd"/>`;
    if (shape === undefined) throw new Error("a map drawn from sprites needs the id of every shape");
    return `<use href="${sprites(shape)}" class="${cls}${width === undefined ? "" : ` w${Math.round(width * 10)}`}"${extra.replace(/ fill="#000" fill-opacity="0"/, "")}/>`;
  };
  const visible = (polys: readonly Polygon[]) => (sprites === undefined ? d(polys) !== "" : polys.length > 0 && onCanvas(polys));
  /** The links that have a name on the map, by href: the name is drawn later, on the top layer, and lights up with its link. */
  const ids = new Map<string, number>();
  /** A shape as a link, or nothing when none of it is on the canvas. The accessible name is the link's; there is no tooltip. */
  const drawn = (href: string, title: string, polys: readonly Polygon[], shape: ShapeId | undefined, cls: string, extra = "") => {
    if (!visible(polys)) return [];
    const element = shapeOf(shape, polys, cls, 0.6, extra);
    if (href === "") return [`<g>${element}</g>`];
    const id = ids.get(href) ?? ids.set(href, ids.size).get(href)!;
    return [link(href, title, element, `p${id}`)];
  };

  const others = input.others(view.visible).map((o) => ({ ...o, polys: project(o.outline, view) }));
  const land = (input.land ?? []).map((outline) => project(outline, view));
  const siblings = (input.siblings ?? []).map((s) => ({ ...s, polys: project(s.outline, view) }));
  const children = input.ground.map((g) => ({ ...g, polys: project(g.outline, view) }));
  const own = selected === undefined ? undefined : { ...selected, polys: project(selected.outline, view) };
  const parent = input.parent === undefined ? undefined : { ...input.parent, polys: project(input.parent.outline, view) };

  // Postcodes (sector view only): tiny dots on a pixel grid, so overplotting thins. Never links, never labelled.
  const spots = [...new Set((input.dots ?? []).map(([e, nn]) => [view.x(e), view.y(nn)] as const).filter(([x, y]) => x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom).map(([x, y]) => `M${Math.round(x / 1.5) * 1.5} ${Math.round(y / 1.5) * 1.5}h0`))];
  const dots = spots.length === 0 ? [] : [`<path class="ink" d="${spots.join("")}" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.45" pointer-events="none"/>`];

  // Names: the selected place first, then its children, then siblings and the other places by size, the parent last.
  const taken: Taken = [];
  const marker = input.marker === undefined ? undefined : { x: view.x(input.marker.position[0]), y: view.y(input.marker.position[1]), label: input.marker.label };
  if (marker !== undefined) taken.push({ left: marker.x - 40, right: marker.x + 40, top: marker.y - 26, bottom: marker.y + 8 });
  const filled = [...(own === undefined ? [] : [own.polys]), ...(selected === undefined ? [] : children.map((g) => g.polys))];
  const skies = [...(selected === undefined ? children.map((g) => g.polys) : []), ...siblings.map((s) => s.polys)];
  const toneAt = (x: number, y: number): Tone => (filled.some((p) => contains(p, x, y)) ? "on" : skies.some((p) => contains(p, x, y)) ? "ts" : "t");
  type Named = Readonly<{ name: string; href?: string; polys: readonly Polygon[]; rank: number; bold?: boolean; avoid?: readonly Polygon[] }>;
  const candidate = (c: Named): Candidate | undefined => {
    const shown = clipPolygons(c.polys, frame);
    const spot = spotOf(c.polys, frame);
    return spot === undefined || shown.length === 0 ? undefined : { name: c.name, polys: shown, spot: [spot.x, spot.y], tone: "t", ...(c.bold === true ? { bold: true } : {}), ...(c.avoid === undefined ? {} : { avoid: c.avoid }) };
  };
  const placeAll = (list: readonly Named[]): readonly (Label & Readonly<{ href: string }>)[] =>
    list.toSorted((a, b) => b.rank - a.rank || a.name.localeCompare(b.name, "en")).flatMap((c) => {
      const cand = candidate(c);
      const label = cand === undefined ? undefined : placeName(cand, frame, taken);
      return label === undefined ? [] : [{ ...label, href: c.href ?? "", tone: toneAt((label.box.left + label.box.right) / 2, (label.box.top + label.box.bottom) / 2) }];
    });
  const sized = (polys: readonly Polygon[]) => area(polygonBox(polys));
  const named = placeAll(children.map((g): Named => ({ name: g.name, href: g.href, polys: g.polys, rank: (g.item === undefined ? undefined : input.items[g.item]?.count) ?? sized(g.polys) })));
  const labels = [
    // A place with children is named by its page; naming it over them would cut the name with their edges.
    ...(own === undefined || children.length > 0 ? [] : placeAll([{ name: own.name, polys: own.polys, rank: Infinity, bold: true }])),
    ...named,
    ...placeAll([...siblings, ...others].map((s): Named => ({ name: s.name, href: s.href, polys: s.polys, rank: sized(s.polys) }))),
    ...(parent === undefined ? [] : placeAll([{ name: parent.name, polys: parent.polys, rank: 0, ...(own === undefined ? {} : { avoid: own.polys }) }])),
  ];
  const note = input.items.length === 0 || named.length >= input.items.length ? "" : `${named.length === 0 ? "No names" : `${named.length} of ${input.items.length} names`} fit; the rest are in the list under the map.`;
  const pin = marker === undefined ? [] : [`<circle class="dot" cx="${marker.x.toFixed(1)}" cy="${marker.y.toFixed(1)}" r="6" stroke-width="2"/>`, `<text class="on" x="${marker.x.toFixed(1)}" y="${(marker.y - 12).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" pointer-events="none">${escape(marker.label)}</text>`];

  const legend = input.items.length === 0 ? undefined : textAt("k", frame.left, layout.legendY + 10, 11, `Names are in the list of ${input.itemUnit}, every area is a link`);
  // Back to front: the other places in view (plain ground), siblings (skies), the selected fill, its children (their edges are the ground colour), the parent's boundary, the selected boundary.
  const landIn = sprites !== undefined && input.landTier !== undefined && (input.land?.length ?? 0) > 0 ? { level: "land", tier: input.landTier, code: "land" } as const : undefined;
  const landShapes = (cls: string, width: number | undefined) =>
    sprites !== undefined ? (landIn === undefined ? [] : [shapeOf(landIn, [], cls, width, ' pointer-events="none"')]) : land.flatMap((polys) => (d(polys) === "" ? [] : [shapeOf(undefined, polys, cls, undefined, ' pointer-events="none"')]));
  const shapes = [
    ...landShapes("land", undefined),
    ...others.flatMap((o) => drawn(o.href, o.name, o.polys, o.shape, "ot")),
    ...siblings.flatMap((s) => drawn(s.href, s.name, s.polys, s.shape, "sb")),
    // The coast and rivers: the edge of the land, over the places beside it (their own edges are thinner and would hide it).
    ...landShapes("coast", undefined),
    ...(own === undefined ? [] : [shapeOf(selected?.shape, own.polys, "sel", undefined, ' pointer-events="none"')]),
    // Children: outlined only, but the inside is still clickable (a painted fill with no opacity). Without a selected place (the index) they are siblings.
    ...children.flatMap((g) => drawn(g.href, `${g.name}${countText(g.count, input.unit)}`, g.polys, g.shape, selected === undefined ? "sb" : "ch", selected === undefined ? "" : ' fill="#000" fill-opacity="0"')),
    ...(parent === undefined ? [] : [shapeOf(input.parent?.shape, parent.polys, "par", 1, ' fill="none" pointer-events="none"')]),
    ...(own === undefined ? [] : [shapeOf(selected?.shape, own.polys, "sl", 2)]),
  ];
  // (the shapes are built after the names so a link can hold its own)
  // Names are the top layer, above every shape, so no later shape paints over one. A name that belongs to a link
  // takes the hover colour with it (the link sits earlier in the document, so the rule goes through :has).
  const lit = labels.flatMap((l) => (l.href === "" || !ids.has(l.href) ? [] : [ids.get(l.href)!]));
  const hover = lit.length === 0 ? "" : `<style>${lit.map((id) => `svg:has(#p${id}:hover) #l${id} text,svg:has(#p${id}:focus-visible) #l${id} text{fill:var(--map-on-hover)}`).join("")}</style>`;
  const names = labels.map((l) => (l.href !== "" && ids.has(l.href) ? `<g id="l${ids.get(l.href)}" pointer-events="none">${labelMarkup(l)}</g>` : labelMarkup(l)));
  // Shared sprites are in metres: one transform fits them to the canvas, and `--u` (metres per px) keeps the lines the same width on every map.
  const ground = sprites === undefined ? shapes : [`<g transform="matrix(${view.scale.toPrecision(9)} 0 0 ${(-view.scale).toPrecision(9)} ${view.x(0).toFixed(3)} ${view.y(0).toFixed(3)})" style="--u:${(1 / view.scale).toFixed(3)}">${shapes.join("")}</g>`];
  const map = [hover, ...ground, ...dots, ...names, ...pin].join("");
  return shell(input, options, { layout, scale: view.scale, map, note, ...(legend === undefined ? {} : { legend }) });
}
