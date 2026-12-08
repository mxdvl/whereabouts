/** Tiered topologies (pipeline/tiered-topology.ts): keep the points a map at `tier` needs. No I/O. */

/**
 * Points tagged (third coordinate; untagged is the `finest` tier) above `tier` go; the ends of every
 * arc stay so rings still close. Quantised arcs are delta-encoded, so they are re-encoded.
 */
export function atTier<T extends Readonly<{ arcs: number[][][] }>>(topology: T, tier: number, finest: number): T {
  const arcs = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    let previousX = 0;
    let previousY = 0;
    const kept: number[][] = [];
    arc.forEach(([dx, dy, tag], i) => {
      x += dx!;
      y += dy!;
      if (i !== 0 && i !== arc.length - 1 && (tag ?? finest) > tier) return;
      kept.push(tag === undefined ? [x - previousX, y - previousY] : [x - previousX, y - previousY, tag]);
      previousX = x;
      previousY = y;
    });
    return kept;
  });
  return { ...topology, arcs };
}
