/**
 * C. Small multiples.
 *
 * One small map for each item of the page's numbered list, every one on the same extent and in a
 * single ink: the item's own postcodes dark, everything else pale. You compare by position and
 * shape, never by matching colours. A larger overview, with the same numbers, shows them all
 * together. Each panel is a link to its page, its caption is the number, the name and the count.
 *
 * Areas with children that have boundaries (a nation, region or authority) get the same
 * treatment: one panel per child with the child in ink and its siblings as outlines.
 *
 * Extent: trimmed to the central postcodes, with a sentence saying how many fall outside.
 * Labels: none on the maps; the caption under each panel is the name, cut to fit.
 * Too many places (panels under 70 px wide) fall back to the overview alone, and say so.
 * Legend: two samples, this place's postcodes and the others, and the scale bar.
 */
import { escape, n } from "../render.ts";
import type { AltInput } from "./model.ts";
import { countText, extentOf, layoutOf, link, makeView, markerKey, missingNote, numberedKey, numbering, outsideNote, pathIn, project, shell, surroundingsMarkup, textAt, type Options, type Taken, type View } from "./kit.ts";

const GAP = 8, CAPTION = 16, BLOCK = 2, MIN_WIDTH = 70;

type Grid = Readonly<{ columns: number; rows: number; width: number; height: number }>;

/** The columns that make the panels largest while the overview takes a 2 by 2 block of cells. */
function gridFor(count: number, aspect: number, space: { width: number; height: number }): Grid | undefined {
  let best: Grid | undefined;
  for (let columns = 2; columns <= 10; columns++) {
    let rows = BLOCK;
    while (columns * rows - BLOCK * BLOCK < count) rows++;
    const byWidth = (space.width - (columns - 1) * GAP) / columns;
    const byHeight = ((space.height - (rows - 1) * GAP) / rows - CAPTION) * aspect;
    const width = Math.min(byWidth, byHeight);
    if (best === undefined || width > best.width) best = { columns, rows, width, height: width / aspect + CAPTION };
  }
  return best === undefined || best.width < MIN_WIDTH ? undefined : best;
}

export function renderMultiples(input: AltInput, options: Options = {}): string {
  const { embedded = false } = options;
  const aloneKey = embedded ? undefined : numberedKey(input.items, input.itemCountUnit, 752);
  const tooMany = gridFor(input.items.length, 1.4, { width: 752, height: embedded ? 640 : 548 }) === undefined;
  // Without panels the numbers need their names: a standalone map carries a key (a page has its list).
  const layout = layoutOf(embedded, tooMany && aloneKey !== undefined ? aloneKey.height + 28 : 0);
  const { frame } = layout;
  const extent = extentOf(input);
  const full = makeView(extent.bounds, frame);
  const spanE = extent.bounds.maxE - extent.bounds.minE, spanN = extent.bounds.maxN - extent.bounds.minN;
  const aspect = Math.max(0.4, Math.min(2.5, spanE / spanN));
  const space = { width: frame.right - frame.left, height: frame.bottom - frame.top };
  const grid = gridFor(input.items.length, aspect, space);

  // The overview: in the 2 by 2 block, or the whole frame when there are too many panels.
  const overviewRect = grid === undefined ? frame : { left: frame.left, top: frame.top, right: frame.left + BLOCK * grid.width + GAP, bottom: frame.top + BLOCK * grid.height + GAP };
  const overview = makeView(extent.bounds, overviewRect);
  const hasPoints = input.points.length > 0;
  const spotsTaken: Taken = [];

  const overviewGround = input.ground.map((g) => link(g.href, g.name, `<title>${escape(`${g.name}${countText(g.count, input.unit)}`)}</title><path class="${hasPoints ? "cx" : "gd"}" d="${pathIn(project(g.outline, overview), overviewRect)}" ${hasPoints ? 'fill="#000" fill-opacity="0" pointer-events="all" stroke-width="0.9" stroke-opacity="0.7"' : 'stroke-width="1"'} stroke-linejoin="round" fill-rule="evenodd"/>`));
  const dotsIn = (view: View, rect: Readonly<{ left: number; right: number; top: number; bottom: number }>, points: readonly { e: number; n: number }[], snap: number) => {
    const seen = new Set<string>();
    for (const p of points) {
      const x = Math.round(view.x(p.e) / snap) * snap, y = Math.round(view.y(p.n) / snap) * snap;
      if (x >= rect.left - 3 && x <= rect.right + 3 && y >= rect.top - 3 && y <= rect.bottom + 3) seen.add(`M${n(x)} ${n(y)}h0`);
    }
    return [...seen].join("");
  };
  const overviewDots = hasPoints ? `<path class="ink" d="${dotsIn(overview, overviewRect, input.points, 1.5)}" fill="none" stroke-width="2" stroke-linecap="round" stroke-opacity="0.5"/>` : "";
  const numbers = numbering(input, overview, spotsTaken, grid === undefined && input.items.length < 30 ? 9 : 7);
  const overviewMarks = [surroundingsMarkup(input.surroundings(full.visible), overview), ...overviewGround, overviewDots, ...numbers.marks].join("");

  if (grid === undefined) {
    const note = `Too many to show one map each: ${input.items.length.toLocaleString("en-GB")} ${input.itemUnit}. ${outsideNote(extent.outside, input.points.length)} ${missingNote(numbers.missing)}`.replace(/\s+/g, " ").trim();
    return shell(input, options, { layout, scale: overview.scale, map: overviewMarks, note, legend: `${legendOf(layout.legendY, frame.left, hasPoints, input)}${aloneKey === undefined ? "" : aloneKey.draw(frame.left, layout.legendY - 18 - aloneKey.height)}` });
  }

  // The panels: one projection at the origin, shared by every panel through <use>.
  const panelRect = { left: 0, top: 0, right: grid.width, bottom: grid.height - CAPTION };
  const panel = makeView(extent.bounds, panelRect, grid.width);
  const sharedGround = input.ground.map((g) => `M${pathIn(project(g.outline, panel), panelRect, 1.6).slice(1)}`).join("");
  const faint = hasPoints ? dotsIn(panel, panelRect, input.points, 1.5) : "";
  const defs = [
    `<clipPath id="mo"><rect x="${n(overviewRect.left)}" y="${n(overviewRect.top)}" width="${n(overviewRect.right - overviewRect.left)}" height="${n(overviewRect.bottom - overviewRect.top)}"/></clipPath>`,
    `<clipPath id="pc"><rect width="${n(grid.width)}" height="${n(grid.height - CAPTION)}"/></clipPath>`,
    `<g id="pg"><path class="cx" d="${sharedGround}" fill="none" stroke-width="0.6" stroke-opacity="0.55" stroke-linejoin="round"/>${faint === "" ? "" : `<path class="ink" d="${faint}" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-opacity="0.22"/>`}</g>`,
  ].join("");

  // One format for every caption: the longest that fits them all.
  const roomFor = Math.floor((grid.width - 18) / 5.6);
  const captions = input.items.every((it) => `${it.name}${countText(it.count, input.itemCountUnit)}`.length <= roomFor) ? "full" : input.items.every((it) => `${it.name}${it.count === undefined ? "" : ` — ${it.count.toLocaleString("en-GB")}`}`.length <= roomFor) ? "counts" : "names";
  const cells = Array.from({ length: grid.columns * grid.rows }, (_, i) => ({ c: i % grid.columns, r: Math.floor(i / grid.columns) })).filter(({ c, r }) => !(c < BLOCK && r < BLOCK));
  const panels = input.items.map((item, i) => {
    const { c, r } = cells[i]!;
    const x = frame.left + c * (grid.width + GAP), y = frame.top + r * (grid.height + GAP);
    const own = hasPoints ? input.points.filter((p) => p.item === i) : [];
    const ground = input.ground.filter((g) => g.item === i);
    const mine = [
      ...ground.map((g) => hasPoints
        ? `<path class="ink" d="${pathIn(project(g.outline, panel), panelRect, 1.4)}" fill="none" stroke-width="1.4" stroke-linejoin="round"/>`
        : `<path class="k" d="${pathIn(project(g.outline, panel), panelRect, 1)}" fill-opacity="0.9" stroke-linejoin="round" fill-rule="evenodd"/>`),
      ...(own.length === 0 ? [] : [`<path class="ink" d="${dotsIn(panel, panelRect, own, 1)}" fill="none" stroke-width="2" stroke-linecap="round"/>`]),
    ].join("");
    const label = `${i + 1}`, name = item.name;
    const room = Math.floor((grid.width - 18) / 5.6);
    const text = `${name}${countText(item.count, input.itemCountUnit)}`;
    const cut = captions === "full" ? text : captions === "counts" ? `${name}${item.count === undefined ? "" : ` — ${item.count.toLocaleString("en-GB")}`}` : name;
    const shown = cut.length <= room ? cut : `${cut.slice(0, Math.max(2, room - 1))}…`;
    const title = `${i + 1}. ${text}`;
    return link(item.href, `${i + 1}. ${name}`, [
      `<title>${escape(title)}</title>`,
      `<g transform="translate(${n(x)} ${n(y)})">`,
      `<rect class="pb" width="${n(grid.width)}" height="${n(grid.height - CAPTION)}" stroke-width="0.8" pointer-events="all"/>`,
      `<g clip-path="url(#pc)"><use href="#pg"/>${mine}</g>`,
      `<text class="k" x="1" y="${n(grid.height - 4)}" font-size="11" font-weight="700">${label}</text>`,
      `<text class="k" x="${n(6 + label.length * 6.4)}" y="${n(grid.height - 4)}" font-size="11">${escape(shown)}</text>`,
      `</g>`,
    ].join(""));
  });

  const note = [outsideNote(extent.outside, input.points.length), missingNote(numbers.missing)].filter((s) => s !== "").join(" ");
  return shell(input, options, { layout, scale: overview.scale, map: `<g clip-path="url(#mo)">${overviewMarks}</g>${panels.join("")}`, defs, note, legend: legendOf(layout.legendY, frame.left, hasPoints, input), unclipped: true });
}

function legendOf(y: number, x: number, hasPoints: boolean, input: AltInput): string {
  const unit = input.itemUnit.replace(/s$/, "").replace(/ie$/, "y");
  const key = markerKey(x, y + 6, `Numbers match the list of ${input.itemUnit}`);
  return hasPoints
    ? `${key.markup}<circle class="k" cx="${key.end + 24}" cy="${y + 6}" r="1.6"/>${textAt("k", key.end + 32, y + 10, 11, `postcodes of the ${unit} shown, pale for the rest`)}`
    : key.markup;
}
