/**
 * The place map of an administrative place (nation, region, authority): its real boundaries as quiet
 * links, each named over its own area with collision handling (`names.ts`). No markers, pills or
 * postcode dots here; postal places are drawn by `postal-map.ts` from Output Areas.
 */
import { escape } from "../render.ts";
import type { AltInput, Area } from "./model.ts";
import { area, extentOf, layoutOf, link, makeView, pathIn, polygonBox, project, shell, spotOf, surroundingsMarkup, textAt, countText, type Options, type Taken } from "./kit.ts";
import { grid, labelMarkup, placeLabel, type Label } from "./names.ts";

export type { Options };
export type { AltInput } from "./model.ts";
export { altInputFor, indexInputFor } from "./model.ts";

/** Names for the items of a map: biggest first, those with no clear place left off, with a sentence saying so. */
type Spot = ReturnType<typeof spotOf>;

/** Names for the children (or, on the index map, the nations), then for the siblings that have room for one. Children come first so a sibling never takes their place. */
function namesOn(input: AltInput, view: ReturnType<typeof makeView>, taken: Taken): Readonly<{ labels: readonly Label[]; siblingLabels: readonly Label[]; note: string }> {
  const { frame } = view;
  const crowd = grid(frame);
  const candidates = input.items.flatMap((item, i) => {
    const owner = input.ground.find((g) => g.item === i);
    const polys = owner === undefined ? undefined : project(owner.outline, view);
    const spot: Spot = item.position !== undefined ? { x: view.x(item.position[0]), y: view.y(item.position[1]), width: Infinity } : polys === undefined ? undefined : spotOf(polys, frame);
    return spot === undefined ? [] : [{ name: item.name, spot, rank: item.count ?? (polys === undefined ? 0 : area(polygonBox(polys))) }];
  });
  // Most important first (the biggest or busiest), ties by name, so the same input gives the same map.
  const place = (list: typeof candidates) => list.toSorted((a, b) => b.rank - a.rank || a.name.localeCompare(b.name, "en")).flatMap(({ name, spot }) => {
    const label = spot === undefined ? undefined : placeLabel(name, [spot.x, spot.y], { frame, taken, crowd, limit: 3, room: spot.width });
    return label === undefined ? [] : [label];
  });
  const labels = place(candidates);
  const siblingLabels = place((input.siblings ?? []).flatMap((s) => {
    const polys = project(s.outline, view);
    const spot = spotOf(polys, frame);
    return spot === undefined ? [] : [{ name: s.name, spot, rank: area(polygonBox(polys)) }];
  }));
  const hidden = input.items.length - labels.length;
  return { labels, siblingLabels, note: hidden <= 0 ? "" : `${labels.length === 0 ? "No names" : `${labels.length} of ${input.items.length} names`} fit; the rest are in the list under the map.` };
}

/** A path as a link (when it has a `href`) with a tooltip. */
const titled = (href: string, name: string, title: string, shape: string) => (href === "" ? `<g><title>${escape(title)}</title>${shape}</g>` : link(href, name, `<title>${escape(title)}</title>${shape}`));

export function renderPlaceMap(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const view = makeView(extentOf(input), frame);
  const d = (outline: Area["outline"], step?: number) => pathIn(project(outline, view), frame, step);
  const selected = input.selected;

  // Back to front: faint surroundings, siblings (a ground tint, links), the selected fill, its children's edges (background-coloured gaps), the parent's boundary, the selected boundary.
  const siblings = (input.siblings ?? []).map((s) => titled(s.href, s.name, s.name, `<path d="${d(s.outline)}" class="sb" stroke-width="1" stroke-linejoin="round" fill-rule="evenodd"/>`));
  const parent = input.parent === undefined ? [] : [`<path d="${d(input.parent.outline)}" class="par" fill="none" stroke-width="2.2" stroke-dasharray="8 4" stroke-linejoin="round"><title>${escape(`${input.parent.name}, the parent`)}</title></path>`];
  const own = selected === undefined ? [] : [`<g><title>${escape(selected.name)}</title><path d="${d(selected.outline)}" class="sel" fill-rule="evenodd"/></g>`];
  // The selected boundary is drawn last, over the children's edges and the parent's boundary.
  const edge = selected === undefined ? [] : [`<path d="${d(selected.outline)}" class="sl" stroke-width="3.2" stroke-linejoin="round" fill-rule="evenodd"/>`];
  // Children: outlined only, but the inside is still clickable (a painted fill with no opacity).
  const paint = selected === undefined ? "" : ' fill="#000" fill-opacity="0"';
  const children = input.ground.map((g) => titled(g.href, g.name, `${g.name}${countText(g.count, input.unit)}`, `<path d="${d(g.outline)}" class="${selected === undefined ? "sb" : "ch"}"${paint} stroke-width="1.2" stroke-linejoin="round" fill-rule="evenodd"/>`));
  // Postcodes (sector view only): tiny dots on a pixel grid, so overplotting thins. Never links, never labelled.
  const spots = [...new Set((input.dots ?? []).map(([e, nn]) => [view.x(e), view.y(nn)] as const).filter(([x, y]) => x >= frame.left && x <= frame.right && y >= frame.top && y <= frame.bottom).map(([x, y]) => `M${Math.round(x / 1.5) * 1.5} ${Math.round(y / 1.5) * 1.5}h0`))];
  const dots = spots.length === 0 ? [] : [`<path class="ink" d="${spots.join("")}" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.45" pointer-events="none"/>`];
  const named = namesOn(input, view, []);
  const y = layout.legendY + 6;
  const legend = textAt("k", frame.left, y + 4, 11, `Names are in the list of ${input.itemUnit}, every area is a link`);
  const map = [surroundingsMarkup(input.surroundings(view.visible), view), ...siblings, ...own, ...children, ...parent, ...edge, ...dots, ...named.siblingLabels.map((l) => labelMarkup(l)), ...named.labels.map((l) => labelMarkup(l, selected === undefined ? "t" : "on"))].join("");
  return shell(input, options, { layout, scale: view.scale, map, note: named.note, legend });
}
