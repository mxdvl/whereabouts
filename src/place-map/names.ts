/**
 * Names on a map. Every place in view is named if its name fits, by one rule:
 * 1. The name is centred on its place (the best spot inside it) and may overflow the shape a little, when
 *    that spot is free of other names.
 * 2. Otherwise it moves, only to get clear of another name and only to a spot inside its own place (so it
 *    never lands over other places for no reason), as near the centre as it can.
 * 3. If neither works, it is left off (the page's list names every place).
 * A name never has a leader or a marker: it stays on its own place. Names are plain text, never stroked.
 * Pure and deterministic: places are tried biggest first, ties by name.
 */
import { escape, n, textWidth } from "../render.ts";
import type { Polygon, Rect } from "./draw.ts";

export type Position = readonly [number, number];
export type Taken = Rect[];

/** `t` on the page ground, `ts` on a sibling's fill, `on` over the selected fill. */
export type Tone = "t" | "ts" | "on";
export type Label = Readonly<{ lines: readonly string[]; x: number; y: number; box: Rect; bold: boolean; tone: Tone }>;

export const LABEL = { size: 13, line: 15.5 } as const;

const overlaps = (a: Rect, b: Rect) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
const inside = (a: Rect, f: Rect) => a.left >= f.left && a.right <= f.right && a.top >= f.top && a.bottom <= f.bottom;
const inflate = (r: Rect, by: number): Rect => ({ left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by });

/** Break a name over two lines at the space nearest the middle. */
export function twoLines(text: string): readonly string[] {
  const mid = text.length / 2;
  let best = -1;
  for (let i = text.indexOf(" "); i !== -1; i = text.indexOf(" ", i + 1)) if (best === -1 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  return best === -1 ? [text] : [text.slice(0, best), text.slice(best + 1)];
}

/** Even-odd containment in the rings of the polygons (holes are outside). */
export function contains(polys: readonly Polygon[], x: number, y: number): boolean {
  let hit = false;
  for (const polygon of polys) {
    for (const ring of polygon) {
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i]!,
          [x1, y1] = ring[i + 1]!;
        if (y0 > y !== y1 > y && x < x0 + ((y - y0) / (y1 - y0)) * (x1 - x0)) hit = !hit;
      }
    }
  }
  return hit;
}

/** The share of a rectangle (sampled on a grid) that lies inside the polygons. */
function share(polys: readonly Polygon[], box: Rect): number {
  let hits = 0,
    total = 0;
  for (let i = 0; i < 9; i++) {
    for (let j = 0; j < 5; j++) {
      total++;
      if (contains(polys, box.left + ((i + 0.5) / 9) * (box.right - box.left), box.top + ((j + 0.5) / 5) * (box.bottom - box.top))) hits++;
    }
  }
  return hits / total;
}

/** Spots inside the polygons on a grid, at most about `cap`, nearest `spot` first. */
function spotsIn(polys: readonly Polygon[], spot: Position, cap = 360): readonly Position[] {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const polygon of polys)
    for (const [x, y] of polygon[0]!) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  const step = Math.max(3, Math.sqrt(((right - left) * (bottom - top)) / cap));
  const found: Position[] = [];
  for (let y = top + step / 2; y < bottom; y += step) for (let x = left + step / 2; x < right; x += step) if (contains(polys, x, y)) found.push([x, y]);
  return found.toSorted((a, b) => Math.hypot(a[0] - spot[0], a[1] - spot[1]) - Math.hypot(b[0] - spot[0], b[1] - spot[1]) || a[0] - b[0] || a[1] - b[1]);
}

export type Candidate = Readonly<{
  name: string;
  /** The place as drawn, in px, cut to the area the names may use. */
  polys: readonly Polygon[];
  /** The best spot inside it. */
  spot: Position;
  bold?: boolean;
  tone: Tone;
  /** Places the name must stay off (a parent's name stays off the selected place, which has names of its own). */
  avoid?: readonly Polygon[];
}>;

/** The label of a place, in the first free spot by the rule above, added to `taken`; `undefined` if none. */
export function placeName({ name, polys, spot, bold = false, tone, avoid }: Candidate, frame: Rect, taken: Taken): Label | undefined {
  const variants = [[name], ...(name.includes(" ") ? [twoLines(name)] : [])];
  const boxAt = (lines: readonly string[], cx: number, cy: number): Rect => {
    const width = Math.max(...lines.map((l) => textWidth(l, bold))) * 1.04 + 4,
      height = lines.length * LABEL.line;
    return { left: cx - width / 2, right: cx + width / 2, top: cy - height / 2, bottom: cy + height / 2 };
  };
  const free = (box: Rect) => inside(box, frame) && !taken.some((t) => overlaps(box, inflate(t, 1.5))) && (avoid === undefined || share(avoid, box) <= 0.1);
  const make = (lines: readonly string[], cx: number, cy: number, box: Rect): Label => ({ lines, x: cx, y: cy - ((lines.length - 1) * LABEL.line) / 2 + 4.5, box, bold, tone });
  let elsewhere: readonly Position[] | undefined;
  for (const least of [0.7, 0.35]) {
    for (const lines of variants) {
      const box = boxAt(lines, spot[0], spot[1]);
      if (free(box) && share(polys, box) >= least) return keep(make(lines, spot[0], spot[1], box), taken);
    }
    elsewhere ??= spotsIn(polys, spot);
    for (const [cx, cy] of elsewhere) {
      for (const lines of variants) {
        const box = boxAt(lines, cx, cy);
        if (free(box) && share(polys, box) >= least) return keep(make(lines, cx, cy, box), taken);
      }
    }
  }
  return undefined;
}

function keep(label: Label, taken: Taken): Label {
  taken.push(label.box);
  return label;
}

/** The markup of a name: plain text, never stroked. */
export function labelMarkup(label: Label): string {
  const tspans = label.lines.map((line, i) => `<tspan x="${n(label.x)}" dy="${i === 0 ? 0 : LABEL.line}">${escape(line)}</tspan>`).join("");
  return `<text class="${label.tone}" x="${n(label.x)}" y="${n(label.y)}" text-anchor="middle" font-size="${LABEL.size}" font-weight="${label.bold ? 700 : 400}" pointer-events="none">${tspans}</text>`;
}
