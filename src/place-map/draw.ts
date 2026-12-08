/** Geometry and colour helpers for the place maps: oklch colours, clipping to a rectangle, thinning outlines to a path. Pure. */
import { n } from "../render.ts";

export type Colour = Readonly<{ hex: string; oklch: string }>;

const srgb = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** oklch to sRGB hex, lowering chroma until the colour is inside sRGB (as CSS gamut mapping does, roughly). */
export function colour(l: number, c: number, h: number): Colour {
  for (let chroma = c; ; chroma -= 0.005) {
    const a = Math.max(chroma, 0) * Math.cos((h * Math.PI) / 180),
      b = Math.max(chroma, 0) * Math.sin((h * Math.PI) / 180);
    const [ll, mm, ss] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((v) => v ** 3) as [number, number, number];
    const rgb = [4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss, -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss, -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss];
    if (chroma <= 0 || rgb.every((v) => v >= -0.0005 && v <= 1.0005)) {
      const hex = rgb
        .map((v) =>
          Math.round(Math.min(1, Math.max(0, srgb(Math.min(1, Math.max(0, v))))) * 255)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
      return { hex: `#${hex}`, oklch: `oklch(${(l * 100).toFixed(1)}% ${c} ${h})` };
    }
  }
}

// --- geometry ---

type Position = readonly [number, number];
export type Rect = Readonly<{ left: number; top: number; right: number; bottom: number }>;
export type Polygon = readonly (readonly Position[])[];

/** Sutherland-Hodgman against a rectangle. Rings are closed. `undefined` when nothing is left. */
function clipRing(ring: readonly Position[], rect: Rect): readonly Position[] | undefined {
  let points: Position[] = ring.slice(0, -1);
  const edges: readonly (readonly [number, boolean, number])[] = [
    [0, true, rect.left],
    [0, false, rect.right],
    [1, true, rect.top],
    [1, false, rect.bottom],
  ];
  for (const [axis, greater, value] of edges) {
    const inside = (p: Position) => (greater ? p[axis]! >= value : p[axis]! <= value);
    const cross = (a: Position, b: Position): Position => {
      const t = (value - a[axis]!) / (b[axis]! - a[axis]!);
      return axis === 0 ? [value, a[1]! + t * (b[1]! - a[1]!)] : [a[0]! + t * (b[0]! - a[0]!), value];
    };
    const out: Position[] = [];
    points.forEach((current, i) => {
      const previous = points[(i + points.length - 1) % points.length]!;
      if (inside(current)) {
        if (!inside(previous)) out.push(cross(previous, current));
        out.push(current);
      } else if (inside(previous)) out.push(cross(previous, current));
    });
    points = out;
    if (points.length < 3) return undefined;
  }
  return [...points, points[0]!];
}

export function ringBox(ring: readonly Position[]): Rect {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const [x, y] of ring) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
}

/** The polygons cut to the rectangle, dropping what lies wholly outside; rings that sit inside are not copied. */
export function clipPolygons(polys: readonly Polygon[], rect: Rect): readonly Polygon[] {
  return polys.flatMap((polygon) => {
    const rings = polygon.flatMap((ring, i) => {
      const box = ringBox(ring);
      if (box.right < rect.left || box.left > rect.right || box.bottom < rect.top || box.top > rect.bottom) return i === 0 ? [undefined] : [];
      const inside = box.left >= rect.left && box.right <= rect.right && box.top >= rect.top && box.bottom <= rect.bottom;
      return [inside ? ring : clipRing(ring, rect)];
    });
    return rings[0] === undefined ? [] : [rings.filter((r) => r !== undefined)];
  });
}

/** Points closer than this to the one before are dropped: detail the screen cannot show, and bytes the page does not need. */
const MIN_STEP = 1.2;

/** The rings with points within `step` of the last kept dropped, closed again; rings left with fewer than four points go. */
export function thin(polygon: Polygon, step: number): Polygon {
  return polygon.flatMap((ring) => {
    const kept: Position[] = [];
    for (const point of ring.slice(0, -1)) {
      const last = kept.at(-1);
      if (last === undefined || Math.hypot(point[0] - last[0], point[1] - last[1]) >= step) kept.push(point);
    }
    return kept.length < 3 ? [] : [[...kept, kept[0]!]];
  });
}

/** A path from polygons already in px: rounded to 0.1, points within `MIN_STEP` of the last kept dropped, specks left out. */
export function pathOf(polys: readonly Polygon[], step = MIN_STEP): string {
  return polys
    .flatMap((polygon) =>
      polygon.flatMap((ring) => {
        const kept: Position[] = [];
        for (const point of ring.slice(0, -1)) {
          const last = kept.at(-1);
          if (last === undefined || Math.hypot(point[0] - last[0], point[1] - last[1]) >= step) kept.push(point);
        }
        return kept.length < 3 ? [] : [`M${kept.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`];
      }),
    )
    .join("");
}
