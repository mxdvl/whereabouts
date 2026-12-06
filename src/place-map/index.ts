/**
 * The place map: one design for every place that has one (nation, region, authority, area, district,
 * sector), chosen in GitHub issue 37 and pull request 38 (the alternatives are recoverable from the tag
 * `design/maps-alternatives`; see docs/design/maps/README.md).
 *
 * Markers say the place's identity (`identity.ts`): the page's list prints the same circle or pill, and
 * every marker is a link. Real boundaries (wards, authorities) are the shaded or outlined layer; postcodes
 * are tiny unlabelled dots, never links. The view is trimmed to the central postcodes, with a note.
 * A marker that would overlap another is nudged to the nearest free place with a thin leader to its true position.
 */
import { escape, n } from "../render.ts";
import type { AltInput } from "./model.ts";
import { area, extentOf, layoutOf, link, makeView, missingNote, numbering, outsideNote, pathIn, polygonBox, project, shell, spotOf, surroundingsMarkup, textAt, countText, type Options, type Taken } from "./kit.ts";
import { grid, labelMarkup, placeLabel, type Label } from "./names.ts";

export type { Options };
export type { AltInput } from "./model.ts";
export { altInputFor, indexInputFor } from "./model.ts";

/** The one sentence under a map whose markers carry their place's code. */
export const identityKey = (input: AltInput): string =>
  input.codePrefix === "" ? `Markers show the code of each ${input.itemUnit.replace(/s$/, "")}` : `Markers show the part of the code after ${input.codePrefix}`;

/** The map as an SVG string: pure and deterministic. `embedded` leaves out the header and attribution (the page has them) and any numbered key (the page's list is the key). */
type Spot = ReturnType<typeof spotOf>;

/** Names for the items of a map: biggest first, those with no clear place left off, with a sentence saying so. */
function namesOn(input: AltInput, view: ReturnType<typeof makeView>, inFrame: AltInput["points"], taken: Taken): Readonly<{ labels: readonly Label[]; note: string }> {
  const { frame } = view;
  const crowd = grid(frame);
  for (const p of inFrame) crowd.add(view.x(p.e), view.y(p.n));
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
  return { labels, note: hidden <= 0 ? "" : `${labels.length === 0 ? "No names" : `${labels.length} of ${input.items.length} names`} fit${input.points.length > 0 ? " without crossing the dots" : ""}; the rest are in the list under the map.` };
}

export function renderPlaceMap(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  // Markers that are positions need the list as a key when there is no page around the map; markers that are codes do not.
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const extent = extentOf(input);
  const view = makeView(extent.bounds, frame);
  const hasPoints = input.points.length > 0;

  // The ground: real boundaries as links. Over postcodes they are hairlines; alone, a quiet fill.
  const ground = input.ground.map((g) => {
    const d = pathIn(project(g.outline, view), frame);
    const title = `${g.name}${countText(g.count, input.unit)}`;
    const shape = hasPoints
      ? `<path d="${d}" class="cx" fill="#000" fill-opacity="0" pointer-events="all" stroke-width="0.9" stroke-opacity="0.7" stroke-linejoin="round" fill-rule="evenodd"/>`
      : `<path d="${d}" class="gd" stroke-width="1.2" stroke-linejoin="round" fill-rule="evenodd"/>`;
    return g.href === "" ? `<g><title>${escape(title)}</title>${shape}</g>` : link(g.href, g.name, `<title>${escape(title)}</title>${shape}`);
  });

  // Postcodes: one path of tiny dots on a pixel grid (thinning the overplotting). Never links, never labelled.
  const inFrame = input.points.filter((p) => view.x(p.e) >= frame.left - 4 && view.x(p.e) <= frame.right + 4 && view.y(p.n) >= frame.top - 4 && view.y(p.n) <= frame.bottom + 4);
  const dots = inFrame.length === 0 ? [] : [`<path class="ink" d="${[...new Set(inFrame.map((p) => `M${Math.round(view.x(p.e) / 1.5) * 1.5} ${Math.round(view.y(p.n) / 1.5) * 1.5}h0`))].join("")}" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.45"/>`];

  const taken: Taken = [];
  // Places with a code wear it as a marker; places with only a name (wards, authorities, regions, nations) are named.
  const named = input.identity ? undefined : namesOn(input, view, inFrame, taken);
  const { leaders, marks, missing } = input.identity ? numbering(input, view, taken, input.items.length > 30 ? 8 : 9) : { leaders: "", marks: [] as string[], missing: [] as string[] };
  const note = [outsideNote(extent.outside, input.points.length), named === undefined ? missingNote(missing, input.identity) : named.note].filter((s) => s !== "").join(" ");

  const y = layout.legendY + 6;
  const words = input.identity ? identityKey(input) : `Names are in the list of ${input.itemUnit}, every area is a link`;
  const end = frame.left + words.length * 6.1;
  const legend = [
    textAt("k", frame.left, y + 4, 11, words),
    ...(hasPoints ? [`<circle class="k" cx="${n(end + 24)}" cy="${y}" r="2.4" fill-opacity="0.75"/>`, textAt("k", end + 32, y + 4, 11, "a postcode")] : []),
  ].join("");

  return shell(input, options, { layout, scale: view.scale, map: [surroundingsMarkup(input.surroundings(view.visible), view), ...ground, ...dots, leaders, ...marks, ...(named?.labels.map(labelMarkup) ?? [])].join(""), note, legend });
}
