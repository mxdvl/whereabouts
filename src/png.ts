import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { FONT_FAMILY, FONT_FILES } from "./fonts.ts";

// Relative to src/ and to dist/, so the same path works in both.
const fontFiles = FONT_FILES.map((name) => fileURLToPath(new URL(`../fonts/${name}`, import.meta.url)));

/** Rasterise an SVG so image-capable clients (and models) can see it. */
export function toPng(svg: string, width = 800): Uint8Array {
  const resvg = new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: false, fontFiles, defaultFontFamily: FONT_FAMILY },
  });
  return resvg.render().asPng();
}
