/**
 * The mxdvl.com palette, shared by the HTML pages (CSS `oklch()`) and the PNG maps.
 *
 * Source: the site's `lch()` colours in its Layout.svelte, converted to oklch and
 * rounded to 3 significant digits. Most of them are outside sRGB, so browsers map
 * them into the display's gamut. resvg has no `oklch()`, so `hex` holds each colour
 * gamut-mapped into sRGB (CSS Color 4 style, culori `toGamut`) for the PNGs.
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
  /** Not on the site: faint lines such as outlines of surrounding areas. Opaque, so shared edges drawn twice look the same. */
  faint: { oklch: "oklch(82% 0.03 212)", hex: "#afcacf" },
  /** Dark scheme only. */
  darkClouds: { oklch: "oklch(28.9% 0.0749 211)", hex: "#00333f" },
  darkSkies: { oklch: "oklch(21% 0.086 207)", hex: "#001f25" },
} as const;
