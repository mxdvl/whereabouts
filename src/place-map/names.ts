/**
 * Names on a map: for places that have a name and no code to show (wards, authorities, regions, nations),
 * the map prints the name, not a number. Names are placed biggest first, each where it crosses the fewest
 * postcode dots and other names, with a leader when moved; one that has no clear place is left off the map
 * (the page's tree lists every place). Recovered from the tag `design/maps-alternatives` (design D), pure.
 */
import { escape, n, textWidth } from "../render.ts";
import type { Rect } from "./geometry.ts";

export type Position = readonly [number, number];
export type Taken = Rect[];

export type Grid = Readonly<{ add: (x: number, y: number, weight?: number) => void; crowd: (r: Rect) => number }>;

/** Counts of things (dots, filled cells) in 6 px squares; `crowd` sums them under a rectangle. */
export function grid(frame: Rect, cell = 6): Grid {
  const cols = Math.ceil((frame.right - frame.left) / cell) + 1, rows = Math.ceil((frame.bottom - frame.top) / cell) + 1;
  const counts = new Uint16Array(cols * rows);
  const at = (x: number, y: number) => ({ c: Math.floor((x - frame.left) / cell), r: Math.floor((y - frame.top) / cell) });
  return {
    add: (x, y, weight = 1) => {
      const { c, r } = at(x, y);
      if (c >= 0 && c < cols && r >= 0 && r < rows) counts[r * cols + c]! += weight;
    },
    crowd: (rect) => {
      const a = at(rect.left, rect.top), b = at(rect.right, rect.bottom);
      let sum = 0;
      for (let r = Math.max(a.r, 0); r <= Math.min(b.r, rows - 1); r++) for (let c = Math.max(a.c, 0); c <= Math.min(b.c, cols - 1); c++) sum += counts[r * cols + c]!;
      return sum;
    },
  };
}



const overlaps = (a: Rect, b: Rect) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
const inside = (a: Rect, f: Rect) => a.left >= f.left && a.right <= f.right && a.top >= f.top && a.bottom <= f.bottom;
const inflate = (r: Rect, by: number): Rect => ({ left: r.left - by, right: r.right + by, top: r.top - by, bottom: r.bottom + by });

export type Label = Readonly<{ lines: readonly string[]; x: number; y: number; box: Rect; leader?: readonly [number, number, number, number]; anchor: Position; bold: boolean }>;

export const LABEL = { size: 13, line: 15.5 } as const;

/** Break a name over two lines at the space nearest the middle. */
export function twoLines(text: string): readonly string[] {
  const mid = text.length / 2;
  let best = -1;
  for (let i = text.indexOf(" "); i !== -1; i = text.indexOf(" ", i + 1)) if (best === -1 || Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  return best === -1 ? [text] : [text.slice(0, best), text.slice(best + 1)];
}

const DIRECTIONS = Array.from({ length: 16 }, (_, i) => (i * Math.PI) / 8);
const RADII = [0, 22, 40, 62, 90, 124];

/** The best clear place for a name near `anchor`, or `undefined` (a hidden name is better than one cut through by dots). */
export function placeLabel(text: string, anchor: Position, { frame, taken, crowd, limit, bold = false, room = Infinity }: Readonly<{ frame: Rect; taken: Taken; crowd: Grid; limit: number; bold?: boolean; room?: number }>): Label | undefined {
  const variants = [[text], ...(text.includes(" ") ? [twoLines(text)] : [])];
  let best: { label: Label; cost: number } | undefined;
  for (const lines of variants) {
    const width = Math.max(...lines.map((l) => textWidth(l, bold))) * 1.06 + 6, height = lines.length * LABEL.line + 2;
    for (const radius of RADII) {
      for (const angle of radius === 0 ? [0] : DIRECTIONS) {
        const cx = anchor[0] + radius * Math.cos(angle) * (radius === 0 ? 0 : 1 + width / 140), cy = anchor[1] + radius * Math.sin(angle);
        const box: Rect = { left: cx - width / 2, right: cx + width / 2, top: cy - height / 2, bottom: cy + height / 2 };
        if (!inside(box, frame) || taken.some((t) => overlaps(box, inflate(t, 2)))) continue;
        const crowded = crowd.crowd(box);
        if (crowded > limit) continue;
        if (radius === 0 && width > room) continue;
        const cost = crowded * 4 + radius * 0.4 + (lines.length - 1) * 6 + (radius > 0 ? 8 : 0);
        if (best === undefined || cost < best.cost) {
          const leader = radius === 0 ? undefined : leaderFrom(box, anchor);
          best = { label: { lines, x: cx, y: cy - ((lines.length - 1) * LABEL.line) / 2 + 4.5, box, anchor, bold, ...(leader === undefined ? {} : { leader }) }, cost };
        }
      }
    }
  }
  if (best !== undefined) taken.push(best.label.box);
  return best?.label;
}

function leaderFrom(box: Rect, anchor: Position): readonly [number, number, number, number] {
  const x = Math.min(Math.max(anchor[0], box.left), box.right), y = Math.min(Math.max(anchor[1], box.top), box.bottom);
  return [x, y, anchor[0], anchor[1]];
}

/** `tone` is the class of the text: `t` on the page ground, `on` over the selected fill. */
export function labelMarkup(label: Label, tone: "t" | "on" = "t"): string {
  const tspans = label.lines.map((line, i) => `<tspan x="${n(label.x)}" dy="${i === 0 ? 0 : LABEL.line}">${escape(line)}</tspan>`).join("");
  const leader = label.leader === undefined
    ? ""
    : `<path class="ln" d="M${n(label.leader[0])} ${n(label.leader[1])}L${n(label.leader[2])} ${n(label.leader[3])}" fill="none" stroke-width="1"/><circle class="${tone === "on" ? "on" : "pt"}" cx="${n(label.anchor[0])}" cy="${n(label.anchor[1])}" r="2"/>`;
  return `${leader}<text class="${tone}" x="${n(label.x)}" y="${n(label.y)}" text-anchor="middle" font-size="${LABEL.size}" font-weight="${label.bold ? 700 : 400}" stroke-width="3" stroke-linejoin="round" paint-order="stroke" pointer-events="none">${tspans}</text>`;
}
