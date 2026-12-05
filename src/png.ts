import { Resvg } from "@resvg/resvg-js";

/** Rasterise an SVG so image-capable clients (and models) can see it. */
export function toPng(svg: string): Uint8Array {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: 800 },
    font: { loadSystemFonts: true, defaultFontFamily: "Helvetica" },
  });
  return resvg.render().asPng();
}
