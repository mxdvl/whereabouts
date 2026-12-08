/**
 * The mxdvl.com palette, shared by the HTML pages and the SVG maps (CSS `oklch()`, with a hex fallback).
 *
 * Source: the site's `lch()` colours in its Layout.svelte, converted to oklch and
 * rounded to 3 significant digits. Most of them are outside sRGB, so browsers map
 * them into the display's gamut. `hex` holds each colour gamut-mapped into sRGB
 * (CSS Color 4 style, culori `toGamut`): the fallback for browsers without `oklch()`.
 * To regenerate: convert the oklch values with culori and `toGamut("rgb", "oklch")`.
 */
export const PALETTE = {
  ocean: { oklch: "oklch(63.8% 0.22 201)", hex: "#00a1ab" },
  glint: { oklch: "oklch(72.4% 0.245 41.4)", hex: "#ff6e27" },
  earth: { oklch: "oklch(21.5% 0.273 188)", hex: "#00211e" },
  clouds: { oklch: "oklch(98.2% 0.0172 212)", hex: "#edfdff" },
  skies: { oklch: "oklch(91.2% 0.0346 212)", hex: "#c9e9ef" },
  /** Not on the site: secondary text, between earth and clouds. */
  muted: { oklch: "oklch(48% 0.04 200)", hex: "#426566" },
  /** Not on the site: secondary text on the dark scheme. */
  mutedDark: { oklch: "oklch(78% 0.04 205)", hex: "#9abfc4" },
  /** Maps only: the area outside England and Wales, a step off the land (clouds) towards skies. */
  sea: { oklch: "oklch(95.4% 0.026 212)", hex: "#ddf5fa" },
  /** Maps only, dark scheme: the area outside England and Wales, between the siblings (darkSkies) and the land (darkClouds). */
  darkSea: { oklch: "oklch(25.5% 0.075 209)", hex: "#00292e" },
  /** Dark scheme only. */
  darkClouds: { oklch: "oklch(28.9% 0.0749 211)", hex: "#00333f" },
  darkSkies: { oklch: "oklch(21% 0.086 207)", hex: "#001f25" },
  /** Not on the site: the tint of sibling areas on the dark scheme. */
  darkGround: { oklch: "oklch(40% 0.045 205)", hex: "#284f53" },
  /** Not on the site: hairlines of faint areas, light and dark. */
  line: { oklch: "oklch(60% 0.04 205)", hex: "#64888c" },
  lineDark: { oklch: "oklch(70% 0.045 205)", hex: "#7ea7ac" },
} as const;
