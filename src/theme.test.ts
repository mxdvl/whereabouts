import assert from "node:assert/strict";
import { test } from "node:test";
import { PALETTE } from "./theme.ts";

/** sRGB hex to oklab (Ottosson), enough to compare lightness and hue. */
function oklab(hex: string): readonly [number, number, number] {
  function lin(i: number): number {
    const v = parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  const [r, g, b] = [lin(0), lin(1), lin(2)] as const;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

for (const [name, { oklch, hex }] of Object.entries(PALETTE)) {
  test(`${name}: hex is a gamut-mapped version of ${oklch}`, () => {
    const [, L, C, H] = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(oklch)!.map(Number) as [number, number, number, number];
    const [l, a, b] = oklab(hex);
    // Mapping into sRGB keeps lightness and hue close; it reduces chroma.
    assert.ok(Math.abs(l - L / 100) < 0.02, `lightness ${l} vs ${L / 100}`);
    if (Math.hypot(a, b) > 0.02) {
      const hue = ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
      assert.ok(Math.abs(hue - H) < 12 || Math.abs(hue - H) > 348, `hue ${hue} vs ${H}`);
    }
    assert.ok(Math.hypot(a, b) <= C + 0.01);
  });
}
