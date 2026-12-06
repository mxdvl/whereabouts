/**
 * D. Quiet dots: the current idea, done properly.
 *
 * Wards are shaded by their postcode count in five soft steps of one hue (so ink stays readable
 * on every step), and postcodes are small single-ink dots: two data encodings, no more. The view
 * is trimmed to the central postcodes with a sentence saying how many fall outside. Only the
 * busiest wards are named, each where it crosses the fewest dots, with a leader line when moved;
 * the other wards are links without a name on the map (and in the list). There is no label for
 * the faint surroundings. One legend: the shading scale with its smallest and largest count.
 *
 * Sectors: not told apart on the map (that was the nine hues that were unreadable); the
 * numbered list and its pages tell them apart, or add A's numbers (see the README).
 */
import { escape } from "../render.ts";
import type { AltInput } from "./model.ts";
import { area, countText, extentOf, grid, labelMarkup, layoutOf, link, makeView, outsideNote, pathIn, placeLabel, polygonBox, project, rampLegend, shell, spotOf, surroundingsMarkup, textAt, type Label, type Options, type Taken } from "./kit.ts";

const SNAP = 2;

export function renderQuiet(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const extent = extentOf(input);
  const view = makeView(extent.bounds, frame);
  const shaded = input.unit !== undefined && input.ground.every((g) => g.count !== undefined);

  // Shading steps on the square root of the count, between the smallest and the largest ward.
  const counts = input.ground.map((g) => g.count ?? 0);
  const lo = Math.min(...counts), hi = Math.max(...counts);
  const stepOf = (count: number) => (hi === lo ? 2 : Math.min(4, Math.floor(((Math.sqrt(count) - Math.sqrt(lo)) / (Math.sqrt(hi) - Math.sqrt(lo))) * 5)));

  const ground = input.ground.map((g) => {
    const polys = project(g.outline, view);
    const d = pathIn(polys, frame);
    const fill = shaded ? `s${stepOf(g.count ?? 0)}` : "gd";
    return { g, polys, markup: link(g.href, g.name, `<title>${escape(`${g.name}${countText(g.count, input.unit)}`)}</title><path class="${fill} ${shaded ? "sg" : "gd"}" d="${d}" stroke-width="${shaded ? 0.9 : 1.2}" stroke-linejoin="round" fill-rule="evenodd"/>`) };
  });

  // Postcodes: one path, snapped to a 2 px grid so overplotting costs nothing.
  const crowd = grid(frame);
  const seen = new Set<string>();
  for (const p of input.points) {
    const x = Math.round(view.x(p.e) / SNAP) * SNAP, y = Math.round(view.y(p.n) / SNAP) * SNAP;
    if (x < frame.left - 4 || x > frame.right + 4 || y < frame.top - 4 || y > frame.bottom + 4) continue;
    if (!seen.has(`${x},${y}`)) { seen.add(`${x},${y}`); crowd.add(x, y); }
  }
  const dots = seen.size === 0 ? "" : `<path class="ink" d="${[...seen].map((s) => `M${s.replace(",", " ")}h0`).join("")}" fill="none" stroke-width="2.8" stroke-linecap="round" stroke-opacity="0.8"/>`;

  // Names: the busiest wards (the biggest on the map when nothing is counted).
  const taken: Taken = [];
  const rank = (e: (typeof ground)[number]) => (shaded ? (e.g.count ?? 0) : area(polygonBox(e.polys)));
  const most = shaded ? 8 : 12;
  const candidates = ground.toSorted((a, b) => rank(b) - rank(a) || a.g.name.localeCompare(b.g.name, "en")).slice(0, most);
  const labels: Label[] = candidates.flatMap(({ polys, g }) => {
    const spot = spotOf(polys, frame);
    if (spot === undefined) return [];
    const label = placeLabel(g.name, [spot.x, spot.y], { frame, taken, crowd, limit: 3, bold: !shaded, room: spot.width });
    return label === undefined ? [] : [label];
  });
  const hidden = ground.length - labels.length;

  const note = [
    outsideNote(extent.outside, input.points.length),
    hidden > 0 ? `${labels.length === 0 ? "No names" : `${labels.length} of ${ground.length} names`} fit${input.points.length > 0 ? " without crossing the dots" : ", the largest areas first"}; every area is a link and in the list.` : "",
  ].filter((s) => s !== "").join(" ");

  const y = layout.legendY;
  const legend = [
    ...(shaded ? [rampLegend(frame.left, y, [0, 1, 2, 3, 4].map((i) => `s${i}`), lo.toLocaleString("en-GB"), hi.toLocaleString("en-GB"), `Postcodes in each ${input.place.level === "area" ? "local authority" : "ward"}`)] : []),
    ...(input.points.length > 0 ? [`<circle class="k" cx="${frame.left + 330}" cy="${y + 6}" r="1.6"/>`, textAt("k", frame.left + 342, y + 10, 11, "one postcode")] : []),
  ].join("");

  const map = [surroundingsMarkup(input.surroundings(view.visible), view), ...ground.map((e) => e.markup), dots, ...labels.map(labelMarkup)].join("");
  return shell(input, options, { layout, scale: view.scale, map, note, legend });
}
