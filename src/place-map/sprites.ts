/**
 * The shared sprites a pre-built page draws its shapes from (`pipeline/sprites.ts` writes them): one `<path id>`
 * per shape in BNG metres, never repeated in a page. A page is a `<use href="/maps/<file>.svg#<id>">` per place,
 * styled by classes (so the sprites carry no colour of their own and follow the page theme through the CSS custom
 * properties). Pure: no I/O.
 */
import type { Outline, ShapeId } from "./model.ts";

export type { ShapeId };
/** Where a shape lives: the URL of its sprite file and its id in it. */
export type Sprites = (shape: ShapeId) => string;

const num = (value: number): string => String(Math.round(value));

/** An outline as one path in whole metres: each ring `M x y` then relative steps, closed. Rings of fewer than three points are left out. */
export function spritePath(outline: Outline): string {
  const polygons = outline.type === "Polygon" ? [outline.coordinates] : outline.coordinates;
  let d = "";
  for (const polygon of polygons) {
    for (const ring of polygon) {
      const points: [number, number][] = [];
      for (const [e, n] of ring.slice(0, -1)) {
        const point: [number, number] = [Math.round(e!), Math.round(n!)];
        const last = points.at(-1);
        if (last === undefined || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
      }
      if (points.length < 3) continue;
      d += `M${num(points[0]![0])} ${num(points[0]![1])}l`;
      let previous = "";
      for (let i = 1; i < points.length; i++) {
        const dx = points[i]![0] - points[i - 1]![0],
          dy = points[i]![1] - points[i - 1]![1];
        for (const value of [dx, dy]) {
          const text = String(value);
          d += previous !== "" && value >= 0 ? ` ${text}` : text;
          previous = text;
        }
      }
      d += "z";
    }
  }
  return d;
}
