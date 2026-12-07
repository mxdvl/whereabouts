/**
 * Topology arcs packed as bytes, so a runtime holds an arc as a few bytes in one buffer, not as
 * thousands of `[dx, dy]` arrays (the parsed ward topology was ~80 MB of heap; this is ~3 MB).
 *
 * A packed topology is two files: `<name>.head.txt`, the TopoJSON without its `arcs`, and
 * `<name>.arcs.bin`, the arcs. `pipeline/pack.ts` writes them next to each `<name>.topo.json`.
 * Layout of the `.bin` (little-endian): `u32 count`, `u32 offsets[count + 1]` (byte offsets into
 * the data, from its start), then each arc as pairs of LEB128 varints: `zigzag(dx) * 4 + tag`
 * where `tag` is 0 for an untagged point and `t + 1` for map tier `t` (src/tiers.ts), then `zigzag(dy)`.
 * Deltas are the TopoJSON ones: the first point of an arc is absolute. No I/O, no `node:*`.
 */

export type Transform = Readonly<{ scale: readonly [number, number]; translate: readonly [number, number] }>;
export type PackedArcs = Readonly<{ count: number; offsets: Uint32Array; data: Uint8Array }>;
/** The TopoJSON without its arcs, and the arcs as bytes. */
export type Packed = Readonly<{ head: PackedHead; arcs: PackedArcs }>;
export type PackedHead = Readonly<{ transform: Transform; params?: Readonly<{ tiers?: readonly number[] }>; objects: Readonly<Record<string, { geometries: readonly { type: string; arcs?: unknown; properties?: unknown }[] }>> }> & Readonly<Record<string, unknown>>;

/** Encode parsed TopoJSON arcs (`[dx, dy]` or `[dx, dy, tier]` points). */
export function packArcs(arcs: readonly (readonly (readonly number[])[])[]): Uint8Array {
  const body: number[] = [];
  const offsets = new Uint32Array(arcs.length + 1);
  const put = (value: number): void => {
    let v = value;
    while (v >= 0x80) {
      body.push((v & 0x7f) | 0x80);
      v = Math.floor(v / 128);
    }
    body.push(v);
  };
  const zigzag = (n: number): number => (n < 0 ? -2 * n - 1 : 2 * n);
  arcs.forEach((arc, k) => {
    offsets[k] = body.length;
    for (const [dx, dy, tag] of arc) {
      if (tag !== undefined && !(tag >= 0 && tag <= 2)) throw new Error(`Unsupported tier tag ${tag}`);
      put(zigzag(dx!) * 4 + (tag === undefined ? 0 : tag + 1));
      put(zigzag(dy!));
    }
  });
  offsets[arcs.length] = body.length;
  const out = new Uint8Array(4 + 4 * offsets.length + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, arcs.length, true);
  offsets.forEach((offset, i) => view.setUint32(4 + 4 * i, offset, true));
  out.set(body, 4 + 4 * offsets.length);
  return out;
}

/** Index the bytes of `packArcs` (a view on them; only the offsets are copied). */
export function openArcs(bytes: Uint8Array): PackedArcs {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(0, true);
  const offsets = new Uint32Array(count + 1);
  for (let i = 0; i <= count; i++) offsets[i] = view.getUint32(4 + 4 * i, true);
  return { count, offsets, data: bytes.subarray(4 + 4 * (count + 1)) };
}

/** Split parsed TopoJSON into its head (everything but `arcs`) and its packed arcs. */
export function splitTopology(json: unknown): Readonly<{ head: string; bin: Uint8Array }> {
  const { arcs, ...head } = json as { arcs: readonly (readonly (readonly number[])[])[] };
  return { head: JSON.stringify(head), bin: packArcs(arcs) };
}

/** A packed topology from its two files' contents. */
export function openPacked(head: string, bin: Uint8Array): Packed {
  return { head: JSON.parse(head) as PackedHead, arcs: openArcs(bin) };
}

/** A packed topology built in memory from parsed TopoJSON (tests, the pipeline). */
export function packedFromJson(json: unknown): Packed {
  const { head, bin } = splitTopology(json);
  return openPacked(head, bin);
}

type Point = [number, number];

/** The points of arc `k` kept at `tier` (all if undefined), in BNG metres, forward or `reversed`. */
function arcPoints(arcs: PackedArcs, head: PackedHead, k: number, tier: number | undefined, reversed: boolean): Point[] {
  const { data, offsets } = arcs;
  const [kx, ky] = head.transform.scale;
  const [tx, ty] = head.transform.translate;
  const end = offsets[k + 1]!;
  let at = offsets[k]!;
  const read = (): number => {
    let byte = data[at++]!;
    let value = byte & 0x7f;
    let factor = 128;
    while (byte >= 0x80) {
      byte = data[at++]!;
      value += (byte & 0x7f) * factor;
      factor *= 128;
    }
    return value;
  };
  const points: Point[] = [];
  let x = 0;
  let y = 0;
  const finest = head.params?.tiers === undefined ? 0 : head.params.tiers.length - 1;
  const cut = tier === undefined || tier >= finest ? undefined : tier;
  let first = true;
  while (at < end) {
    const lead = read();
    const second = read();
    const tag = lead % 4;
    const dx = lead >> 2;
    const dy = second;
    x += dx % 2 === 0 ? dx / 2 : -(dx + 1) / 2;
    y += dy % 2 === 0 ? dy / 2 : -(dy + 1) / 2;
    const point: Point = [x * kx + tx, y * ky + ty];
    // A point tagged above `tier` goes, unless it ends the arc (rings must still close).
    const kept = first || at >= end || cut === undefined || (tag === 0 ? finest : tag - 1) <= cut;
    first = false;
    if (kept) points.push(point);
  }
  return reversed ? points.reverse() : points;
}

type Ring = GeoJSON.Position[];

function ring(arcs: PackedArcs, head: PackedHead, indexes: readonly number[], tier: number | undefined): Ring {
  const points: Point[] = [];
  indexes.forEach((i, n) => {
    const part = arcPoints(arcs, head, i < 0 ? ~i : i, tier, i < 0);
    if (n > 0) points.pop(); // the joint is the previous arc's last point, as in topojson-client
    for (const point of part) points.push(point);
  });
  while (points.length < 4) points.push(points[0]!); // as topojson-client does for a degenerate ring
  return points;
}

/** Decode a geometry's rings (a Polygon or MultiPolygon of arc indexes) at `tier`. */
export function decodeGeometry(packed: Packed, geometry: Readonly<{ type: string; arcs?: unknown }>, tier?: number): GeoJSON.Polygon | GeoJSON.MultiPolygon {
  const { arcs, head } = packed;
  const polygon = (rings: unknown): Ring[] => (rings as number[][]).map((indexes) => ring(arcs, head, indexes, tier));
  if (geometry.type === "Polygon") return { type: "Polygon", coordinates: polygon(geometry.arcs) };
  if (geometry.type === "MultiPolygon") return { type: "MultiPolygon", coordinates: (geometry.arcs as unknown[]).map(polygon) };
  throw new Error(`Unsupported geometry ${geometry.type}`);
}

const bounded = (head: PackedHead) => ({ kx: head.transform.scale[0], ky: head.transform.scale[1], tx: head.transform.translate[0], ty: head.transform.translate[1] });

/** Write the bounding box of arc `k` (BNG metres, all its points) to `out[at..at + 3]`: `minE, minN, maxE, maxN`. */
function arcBox({ arcs, head }: Packed, k: number, out: Float64Array, at: number): void {
  const { data, offsets } = arcs;
  const { kx, ky, tx, ty } = bounded(head);
  let i = offsets[k]!;
  const end = offsets[k + 1]!;
  const read = (): number => {
    let byte = data[i++]!;
    let value = byte & 0x7f;
    let factor = 128;
    while (byte >= 0x80) {
      byte = data[i++]!;
      value += (byte & 0x7f) * factor;
      factor *= 128;
    }
    return value;
  };
  let x = 0, y = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  while (i < end) {
    const dx = read() >> 2;
    const dy = read();
    x += dx % 2 === 0 ? dx / 2 : -(dx + 1) / 2;
    y += dy % 2 === 0 ? dy / 2 : -(dy + 1) / 2;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  out[at] = minX * kx + tx; out[at + 1] = minY * ky + ty;
  out[at + 2] = maxX * kx + tx; out[at + 3] = maxY * ky + ty;
}

/** The bounding box of every arc, in BNG metres: `minE, minN, maxE, maxN` for arc `k` at `4 * k`. One pass over the bytes, no objects. */
export function arcBoxes(packed: Packed): Float64Array {
  const boxes = new Float64Array(4 * packed.arcs.count);
  for (let k = 0; k < packed.arcs.count; k++) arcBox(packed, k, boxes, 4 * k);
  return boxes;
}

/** The bounding box of a geometry's arcs (all their points, so a little more than at a coarse tier), without decoding it. */
export function geometryBounds(packed: Packed, geometry: Readonly<{ arcs?: unknown }>): Readonly<{ minE: number; minN: number; maxE: number; maxN: number }> {
  const box = new Float64Array(4);
  let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    arcBox(packed, (value as number) < 0 ? ~(value as number) : (value as number), box, 0);
    minE = Math.min(minE, box[0]!); minN = Math.min(minN, box[1]!); maxE = Math.max(maxE, box[2]!); maxN = Math.max(maxN, box[3]!);
  };
  visit(geometry.arcs);
  return { minE, minN, maxE, maxN };
}

/**
 * A packed topology holding only the named objects, each geometry reduced to its type and arcs (no
 * properties), so what a runtime keeps is the arcs' structure and not the whole parsed head.
 */
export function slim({ head, arcs }: Packed, names: readonly string[]): Packed {
  const objects = Object.fromEntries(names.map((name) => [name, { geometries: head.objects[name]!.geometries.map((g) => ({ type: g.type, arcs: g.arcs })) }]));
  return { arcs, head: { transform: head.transform, ...(head.params === undefined ? {} : { params: head.params }), objects } };
}
