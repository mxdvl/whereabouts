/**
 * The shared sprites of the pre-built site (`src/place-map/sprites.ts`): one `<path id>` per shape in BNG metres, in
 * static files under `/maps/`, tiered like the topology so a nation map never fetches ward detail:
 *
 *   tier-0.svg .. tier-2.svg   nations, regions, authorities and the land at that tier
 *   outline-3-<code>.svg       a region or nation at the ward tier (the parent boundary of an authority page)
 *   land-3.svg                 the land at the ward tier
 *   authorities-<n>.svg        authorities at the ward tier, grouped by place (a Hilbert curve) into files of about SHARD bytes
 *   wards-<n>.svg              wards, the same way: a ward page reads its own file and its neighbours'
 *   postal/areas.svg           every postcode area, at the area map's tier
 *   postal/<area>-<tier>.svg   the districts (and at the district map's tier the area and sectors; at the sector map's tier the sectors) of one postcode area
 *   postal/land-<tier>.svg     the land the Output Areas cover, at each postal tier
 *
 * Offline and deterministic: the same data gives the same bytes.
 */
import type { ShapedGeography as Geography } from "../src/places.ts";
import type { ShapeId } from "../src/place-map/model.ts";
import { spritePath, type Sprites } from "../src/place-map/sprites.ts";

/** About how many bytes of paths a ward or authority file holds before the next one starts. */
const SHARD = 350_000;

export type SpriteSet = Readonly<{ files: ReadonlyMap<string, string>; sprites: Sprites }>;

/** The position of (x, y) on a Hilbert curve over a `2^order` grid: neighbours in space are neighbours in the order. */
export function hilbert(x: number, y: number, order = 16): number {
  let d = 0;
  for (let s = 2 ** (order - 1); s >= 1; s /= 2) {
    const rx = (x & s) > 0 ? 1 : 0, ry = (y & s) > 0 ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (ry === 0) {
      if (rx === 1) { x = s - 1 - x; y = s - 1 - y; }
      [x, y] = [y, x];
    }
  }
  return d;
}

const file = (paths: ReadonlyMap<string, string>) =>
  `<svg xmlns="http://www.w3.org/2000/svg">${[...paths].map(([id, d]) => `<path id="${id}" d="${d}"/>`).join("")}</svg>\n`;

/** Group items in the order of their place into runs of about `SHARD` bytes. */
function pack<T>(items: readonly Readonly<{ item: T; at: readonly [number, number]; bytes: number }>[]): readonly (readonly T[])[] {
  const ordered = items.toSorted((a, b) => hilbert(Math.floor(a.at[0] / 20), Math.floor(a.at[1] / 20)) - hilbert(Math.floor(b.at[0] / 20), Math.floor(b.at[1] / 20)));
  const groups: T[][] = [];
  let size = 0;
  for (const { item, bytes } of ordered) {
    if (groups.length === 0 || size >= SHARD) { groups.push([]); size = 0; }
    groups.at(-1)!.push(item);
    size += bytes;
  }
  return groups;
}

export function buildSprites(geo: Geography): SpriteSet {
  const { wards, outlines, postal } = geo;
  if (outlines === undefined) throw new Error("sprites need the outlines");
  const files = new Map<string, string>();
  /** `file#id` of every shape written, to check every reference a page makes. */
  const known = new Map<string, string>();
  const put = (name: string, id: string, key: string, d: string, into: Map<string, Map<string, string>>) => {
    (into.get(name) ?? into.set(name, new Map()).get(name)!).set(id, d);
    known.set(key, `/maps/${name}.svg#${id}`);
  };
  const out = new Map<string, Map<string, string>>();
  const key = (s: ShapeId) => `${s.level}:${s.tier}:${s.code}`;

  // Tiers 0 to 2 and the land: small, one file per tier.
  for (let tier = 0; tier <= 2; tier++) {
    for (const level of ["nation", "region", "authority"] as const) {
      if (level === "region" && tier === 0) continue;
      if (level === "authority" && tier < 2) continue;
      for (const shape of outlines.all(level, tier)) put(`tier-${tier}`, shape.code, `${level}:${tier}:${shape.code}`, spritePath(shape.outline), out);
    }
  }
  for (let tier = 0; tier <= 3; tier++) put(tier === 3 ? "land-3" : `tier-${tier}`, "land", `land:${tier}:land`, outlines.all("nation", tier).map((s) => spritePath(s.outline)).join(""), out);

  // A region or nation at the ward tier, one file each: only the page of an authority in it draws it (as its parent).
  for (const level of ["nation", "region"] as const) for (const shape of outlines.all(level, 3)) put(`outline-3-${shape.code}`, shape.code, `${level}:3:${shape.code}`, spritePath(shape.outline), out);

  // Authorities and wards at the ward tier, grouped by place.
  const authorities = outlines.all("authority", 3);
  const authorityPaths = authorities.map((shape) => ({ shape, d: spritePath(shape.outline) }));
  const centre = (b: { minE: number; maxE: number; minN: number; maxN: number }) => [(b.minE + b.maxE) / 2, (b.minN + b.maxN) / 2] as const;
  pack(authorityPaths.map((a) => ({ item: a, at: centre(a.shape.bounds), bytes: a.d.length }))).forEach((group, n) => {
    for (const { shape, d } of group.toSorted((a, b) => a.shape.code.localeCompare(b.shape.code))) put(`authorities-${n}`, shape.code, `authority:3:${shape.code}`, d, out);
  });
  const boundsOf = new Map(authorities.map((s) => [s.code, s.bounds]));
  const byAuthority = Map.groupBy(wards.wards, (w) => w.lad);
  const wardPaths = [...byAuthority].map(([lad, list]) => {
    const paths = list.map((w) => ({ code: w.code, d: spritePath(wards.outline(w.code, 3).geometry) }));
    return { lad, paths };
  });
  pack(wardPaths.map((a) => ({ item: a, at: centre(boundsOf.get(a.lad)!), bytes: a.paths.reduce((n, p) => n + p.d.length, 0) }))).forEach((group, n) => {
    for (const { paths } of group.toSorted((a, b) => a.lad.localeCompare(b.lad))) for (const { code, d } of paths.toSorted((a, b) => a.code.localeCompare(b.code))) put(`wards-${n}`, code, `ward:3:${code}`, d, out);
  });

  // Postal shapes, one tier per map (src/postal-map.ts): the area map's areas together and its districts by area; the
  // district map's area, districts and sectors, and the sector map's districts and sectors, each by area; the land at each tier.
  if (postal !== undefined) {
    const idOf = (code: string) => code.replaceAll(" ", "-");
    const areaOf = (code: string) => /^[A-Z]+/.exec(code)![0].toLowerCase();
    const drawn = [[0, "districts"], [1, "areas"], [1, "districts"], [1, "sectors"], [2, "districts"], [2, "sectors"]] as const;
    for (const [tier, plural] of drawn) {
      const level = plural === "areas" ? "area" : plural === "districts" ? "district" : "sector";
      for (const s of postal.all(plural, tier)) put(`postal/${areaOf(s.code)}-${tier}`, idOf(s.code), `${level}:${tier}:${s.code}`, spritePath(s.outline), out);
    }
    for (const s of postal.all("areas", 0)) put("postal/areas", idOf(s.code), `area:0:${s.code}`, spritePath(s.outline), out);
    for (let tier = 0; tier <= 2; tier++) put(`postal/land-${tier}`, "land", `land:${tier}:postal`, spritePath(postal.land(tier)), out);
  }

  for (const [name, paths] of out) files.set(`maps/${name}.svg`, file(paths));
  const sprites: Sprites = (shape) => {
    const href = known.get(key(shape));
    if (href === undefined) throw new Error(`no sprite for ${key(shape)}`);
    return href;
  };
  return { files, sprites };
}
