/**
 * The place map of an administrative place (nation, region, authority): its real boundaries as quiet
 * links, each named over its own area with collision handling (`names.ts`). No markers, pills or
 * postcode dots here; postal places are drawn by `postal-map.ts` from Output Areas.
 */
import { escape } from "../render.ts";
import type { AltInput } from "./model.ts";
import { area, extentOf, layoutOf, link, makeView, pathIn, polygonBox, project, shell, spotOf, surroundingsMarkup, textAt, countText, type Options, type Taken } from "./kit.ts";
import { grid, labelMarkup, placeLabel, type Label } from "./names.ts";

export type { Options };
export type { AltInput } from "./model.ts";
export { altInputFor, indexInputFor } from "./model.ts";

/** Names for the items of a map: biggest first, those with no clear place left off, with a sentence saying so. */
type Spot = ReturnType<typeof spotOf>;

/** Names for the items of a map: biggest first, those with no clear place left off, with a sentence saying so. */
function namesOn(input: AltInput, view: ReturnType<typeof makeView>, taken: Taken): Readonly<{ labels: readonly Label[]; note: string }> {
  const { frame } = view;
  const crowd = grid(frame);
  const candidates = input.items.flatMap((item, i) => {
    const owner = input.ground.find((g) => g.item === i);
    const polys = owner === undefined ? undefined : project(owner.outline, view);
    const spot: Spot = item.position !== undefined ? { x: view.x(item.position[0]), y: view.y(item.position[1]), width: Infinity } : polys === undefined ? undefined : spotOf(polys, frame);
    return spot === undefined ? [] : [{ item, spot, rank: item.count ?? (polys === undefined ? 0 : area(polygonBox(polys))) }];
  });
  // Most important first (the biggest or busiest), ties by name, so the same input gives the same map.
  const labels = candidates.toSorted((a, b) => b.rank - a.rank || a.item.name.localeCompare(b.item.name, "en")).flatMap(({ item, spot }) => {
    const label = spot === undefined ? undefined : placeLabel(item.name, [spot.x, spot.y], { frame, taken, crowd, limit: 3, room: spot.width });
    return label === undefined ? [] : [label];
  });
  const hidden = input.items.length - labels.length;
  return { labels, note: hidden <= 0 ? "" : `${labels.length === 0 ? "No names" : `${labels.length} of ${input.items.length} names`} fit; the rest are in the list under the map.` };
}

export function renderPlaceMap(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const view = makeView(extentOf(input), frame);

  // Real boundaries, each a link with a quiet fill; their names are drawn over them, nudged clear of one another.
  const ground = input.ground.map((g) => {
    const shape = `<path d="${pathIn(project(g.outline, view), frame)}" class="gd" stroke-width="1.2" stroke-linejoin="round" fill-rule="evenodd"/>`;
    const title = `${g.name}${countText(g.count, input.unit)}`;
    return g.href === "" ? `<g><title>${escape(title)}</title>${shape}</g>` : link(g.href, g.name, `<title>${escape(title)}</title>${shape}`);
  });
  const named = namesOn(input, view, []);
  const y = layout.legendY + 6;
  const legend = textAt("k", frame.left, y + 4, 11, `Names are in the list of ${input.itemUnit}, every area is a link`);
  return shell(input, options, { layout, scale: view.scale, map: [surroundingsMarkup(input.surroundings(view.visible), view), ...ground, ...named.labels.map(labelMarkup)].join(""), note: named.note, legend });
}
