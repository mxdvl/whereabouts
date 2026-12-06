/**
 * A. Numbered markers tied to the page's numbered list.
 *
 * The page lists places in a numbered list; the map puts the same number where the place is (in
 * the ward, at the sector's centre, at the district's centre) and the list carries the names. No
 * name on the map, so nothing can collide; every marker and boundary is a link. Postcodes are
 * quiet single-ink dots, so the numbers are what you read.
 *
 * Extent: trimmed to the central postcodes, with a sentence saying how many fall outside.
 * Labels: none; markers that would overlap are nudged to the nearest free place with a leader.
 * Legend: one line saying the numbers match the list; standalone maps (PNG) add a numbered key.
 */
import { escape, n } from "../render.ts";
import type { AltInput } from "./model.ts";
import { extentOf, layoutOf, link, makeView, markerKey, missingNote, numbering, numberedKey, outsideNote, pathIn, project, shell, surroundingsMarkup, textAt, countText, type Options, type Taken } from "./kit.ts";

export function renderNumbered(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const key = embedded ? undefined : numberedKey(input.items, input.itemCountUnit, 752);
  const layout = layoutOf(embedded, key === undefined ? 0 : key.height + 28);
  const { frame } = layout;
  const extent = extentOf(input);
  const view = makeView(extent.bounds, frame);
  const hasPoints = input.points.length > 0;

  // The ground: boundaries as links. Over postcodes they are hairlines; alone, a quiet fill.
  const ground = input.ground.map((g) => {
    const polys = project(g.outline, view);
    const d = pathIn(polys, frame);
    const title = `${g.name}${countText(g.count, input.unit)}`;
    const shape = hasPoints
      ? `<path d="${d}" class="cx" fill="#000" fill-opacity="0" pointer-events="all" stroke-width="0.9" stroke-opacity="0.7" stroke-linejoin="round" fill-rule="evenodd"/>`
      : `<path d="${d}" class="gd" stroke-width="1.2" stroke-linejoin="round" fill-rule="evenodd"/>`;
    return link(g.href, g.name, `<title>${escape(title)}</title>${shape}`);
  });

  // Postcodes: one path of small dots, a pixel grid thinning the overplotting; linked when there are few.
  const inFrame = input.points.filter((p) => view.x(p.e) >= frame.left - 4 && view.x(p.e) <= frame.right + 4 && view.y(p.n) >= frame.top - 4 && view.y(p.n) <= frame.bottom + 4);
  const dots = inFrame.length <= 300
    ? inFrame.map((p) => link(`/postcodes/${p.postcode.replace(" ", "-")}`, p.postcode, `<title>${escape(p.postcode)}</title><circle class="k" cx="${n(view.x(p.e))}" cy="${n(view.y(p.n))}" r="2.4" fill-opacity="0.75"/>`))
    : [`<path class="ink" d="${[...new Set(inFrame.map((p) => `M${Math.round(view.x(p.e) / 1.5) * 1.5} ${Math.round(view.y(p.n) / 1.5) * 1.5}h0`))].join("")}" fill="none" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.45"/>`];

  const taken: Taken = [];
  const { marks, missing } = numbering(input, view, taken, input.items.length > 30 ? 7 : 9);
  const note = [outsideNote(extent.outside, input.points.length), missingNote(missing)].filter((s) => s !== "").join(" ");

  const y = layout.legendY + 6;
  const first = markerKey(frame.left, y, `Numbers match the list of ${input.itemUnit}${key === undefined || input.itemCountUnit === undefined ? "" : `, each with its ${input.itemCountUnit}`}`);
  const legend = [
    first.markup,
    ...(hasPoints ? [`<circle class="k" cx="${first.end + 24}" cy="${y}" r="2.4" fill-opacity="0.75"/>`, textAt("k", first.end + 32, y + 4, 11, "a postcode")] : []),
    ...(key === undefined ? [] : [key.draw(frame.left, layout.legendY - 18 - key.height)]),
  ].join("");

  return shell(input, options, { layout, scale: view.scale, map: [surroundingsMarkup(input.surroundings(view.visible), view), ...ground, ...dots, ...marks].join(""), note, legend });
}
