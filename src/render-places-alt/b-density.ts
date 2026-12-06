/**
 * B. Density, not dots.
 *
 * Postcodes are counted in a grid of hexagons of a round size in metres and shaded in one
 * sequential colour, so nothing overplots, it reads at any count, and no boundary is invented
 * (the hexagons are a measuring grid, said so in the key). Real ward boundaries are hairlines
 * and links over it, with the names of the busiest wards. Lightness carries the count, so it
 * survives colour blindness and greyscale.
 *
 * Sectors: this design does not tell them apart (the colour is spent on density); numbers can be
 * added at the sectors' centres (`renderDensityNumbered`, the combination with A).
 * Extent: trimmed to the central postcodes, with a sentence saying how many fall outside.
 * Labels: the busiest wards, where they cross the fewest filled cells, with a leader when moved;
 * the rest are hidden (they are links, and in the list).
 * Legend: one scale of up to six steps with its smallest and largest count and the hexagon size.
 */
import { escape, n } from "../render.ts";
import type { AltInput } from "./model.ts";
import { countText, extentOf, grid, labelMarkup, layoutOf, link, makeView, markerKey, missingNote, numbering, outsideNote, pathIn, placeLabel, project, rampLegend, shell, spotOf, surroundingsMarkup, textAt, type Label, type Options, type Taken } from "./kit.ts";

/** Hexagon widths (flat to flat, metres) that read as round numbers. */
const SIZES = [20, 25, 50, 75, 100, 150, 200, 250, 400, 500, 750, 1000, 1500, 2000, 3000, 5000, 8000, 10000];
const TARGET_WIDTH = 15;
const SQRT3 = Math.sqrt(3);

/** Which of the six colour classes the `i`th of `k` steps uses. */
const classOf = (i: number, k: number) => (k <= 1 ? 3 : Math.round((i * 5) / (k - 1)));

export function renderDensity(input: AltInput, options: Options = {}, numbers = false): string | undefined {
  if (input.points.length === 0) return undefined;
  const { embedded = false } = options;
  const layout = layoutOf(embedded);
  const { frame } = layout;
  const extent = extentOf(input);
  const view = makeView(extent.bounds, frame);

  // The grid: the round size nearest to a hexagon about 15 px wide.
  const width = SIZES.reduce((a, b) => (Math.abs(Math.log(b * view.scale / TARGET_WIDTH)) < Math.abs(Math.log(a * view.scale / TARGET_WIDTH)) ? b : a));
  const R = (width * view.scale) / SQRT3;
  const counts = new Map<number, { q: number; r: number; count: number }>();
  for (const p of input.points) {
    const px = view.x(p.e) - frame.left, py = view.y(p.n) - frame.top;
    if (px < -R || px > frame.right - frame.left + R || py < -R || py > frame.bottom - frame.top + R) continue;
    // Pixel to the nearest hexagon (pointy top, axial coordinates).
    const fq = ((SQRT3 / 3) * px - py / 3) / R, fr = ((2 / 3) * py) / R;
    let q = Math.round(fq), r = Math.round(fr);
    const s = Math.round(-fq - fr);
    const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s + fq + fr);
    if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
    const key = q * 100003 + r;
    const cell = counts.get(key);
    if (cell === undefined) counts.set(key, { q, r, count: 1 }); else cell.count++;
  }
  const cells = [...counts.values()].toSorted((a, b) => a.r - b.r || a.q - b.q);
  const max = Math.max(1, ...cells.map((c) => c.count));
  const k = Math.min(6, max);
  // Steps follow the square root, so a few very dense cells do not wash out the rest.
  const stepOf = (count: number) => (max === 1 ? 0 : Math.min(k - 1, Math.floor(((Math.sqrt(count) - 1) / (Math.sqrt(max) - 1)) * k)));
  const half = (R * SQRT3) / 2 * 0.94, rr = R * 0.94;
  const crowd = grid(frame);
  const byStep = Array.from({ length: k }, () => [] as string[]);
  for (const { q, r, count } of cells) {
    const cx = frame.left + R * SQRT3 * (q + r / 2), cy = frame.top + R * 1.5 * r;
    crowd.add(cx, cy); crowd.add(cx - half, cy); crowd.add(cx + half, cy);
    byStep[stepOf(count)]!.push(`M${n(cx)} ${n(cy - rr)}l${n(half)} ${n(rr / 2)}v${n(rr)}l${n(-half)} ${n(rr / 2)}l${n(-half)} ${n(-rr / 2)}v${n(-rr)}z`);
  }
  const hexes = byStep.map((paths, i) => (paths.length === 0 ? "" : `<path class="c${classOf(i, k)}" d="${paths.join("")}"/>`));

  // Wards: hairlines and links on top; names for the busiest where they do not cross the grid.
  const ground = input.ground.map((g) => {
    const polys = project(g.outline, view);
    return { g, polys, d: pathIn(polys, frame) };
  });
  const lines = ground.map(({ g, d }) => link(g.href, g.name, `<title>${escape(`${g.name}${countText(g.count, input.unit)}`)}</title><path d="${d}" class="ln" fill="#000" fill-opacity="0" pointer-events="all" stroke-width="1" stroke-linejoin="round" fill-rule="evenodd"/>`));
  const taken: Taken = [];
  const marked = numbers ? numbering(input, view, taken) : { marks: [], missing: [] };
  const labels: Label[] = ground
    .toSorted((a, b) => (b.g.count ?? 0) - (a.g.count ?? 0))
    .slice(0, 10)
    .flatMap(({ g, polys }) => {
      const spot = spotOf(polys, frame);
      if (spot === undefined) return [];
      const label = placeLabel(g.name, [spot.x, spot.y], { frame, taken, crowd, limit: 3, room: spot.width });
      return label === undefined ? [] : [label];
    });

  const note = [outsideNote(extent.outside, input.points.length), missingNote(marked.missing), "Each hexagon is a measuring grid, not a boundary."].filter((s) => s !== "").join(" ");
  const y = layout.legendY;
  const legend = [
    rampLegend(frame.left, y, Array.from({ length: k }, (_, i) => `c${classOf(i, k)}`), "1", max.toLocaleString("en-GB"), `Postcodes in each hexagon, ${width >= 1000 ? `${width / 1000} km` : `${width} m`} across`),
    `<path class="ln" d="M${frame.left + 300} ${y + 6}h24" fill="none" stroke-width="1"/>`,
    textAt("k", frame.left + 330, y + 10, 11, input.place.level === "area" ? "local authority boundary" : "ward boundary"),
    ...(numbers ? [markerKey(frame.left + 480, y + 6, `Numbers match the list of ${input.itemUnit}`).markup] : []),
  ].join("");

  const map = [surroundingsMarkup(input.surroundings(view.visible), view), ...hexes, ...lines, ...labels.map(labelMarkup), ...marked.marks].join("");
  return shell(input, options, { layout, scale: view.scale, map, note, legend });
}

export const renderDensityNumbered = (input: AltInput, options: Options = {}) => renderDensity(input, options, true);
