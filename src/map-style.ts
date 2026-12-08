/**
 * The one colour table of every map, from the palette, as CSS custom properties (`--map-*`).
 * The HTML pages define them once on `:root` (`pages.ts`); an inline SVG just uses them, so it follows the
 * page theme. A standalone SVG carries its own definition block. resvg cannot resolve `var()`, so the PNG
 * swaps each `var(--map-name)` (and any fallback) for the hex of the chosen scheme (`resolveVars`).
 *
 * The roles, the same on every map kind: the selected place has the sibling fill and an accent outline; its
 * parent's boundary is a solid line in the text colour; the edges between its children are the background
 * colour (gaps in the fill). Among the other places in view there is one distinction only: siblings (same
 * parent and level as the selected place) are filled with skies, everything else is the plain background,
 * both with the same thin edge. Names are plain text (never stroked), all of one style but for the selected
 * place's, which is bold; their colour is the one that reads on what they sit on. Back to front: others,
 * siblings, selected fill, children edges, parent, selected boundary.
 */
import { PALETTE } from "./theme.ts";

export type Scheme = "light" | "dark";
type Colour = Readonly<{ hex: string; oklch: string }>;

/** Each variable, without the `--map-` prefix, for light and dark. */
export const MAP_COLOURS: Readonly<Record<string, Readonly<Record<Scheme, Colour>>>> = {
  bg: { light: PALETTE.clouds, dark: PALETTE.darkClouds },
  /** Land (England and Wales) is the background; outside it is the sea colour: a step off the land, between it and the siblings. */
  sea: { light: PALETTE.sea, dark: PALETTE.darkSea },
  ink: { light: PALETTE.earth, dark: PALETTE.clouds },
  muted: { light: PALETTE.muted, dark: PALETTE.mutedDark },
  /** The selected place: the same fill as its siblings; it is told apart by its accent boundary and bold name. */
  selected: { light: PALETTE.skies, dark: PALETTE.darkSkies },
  "selected-line": { light: PALETTE.glint, dark: PALETTE.glint },
  /** Text drawn on the selected fill (its children's names, its own). */
  "on-selected": { light: PALETTE.earth, dark: PALETTE.clouds },
  /** A place under the pointer or keyboard focus: the accent, opaque, with dark text on it. */
  hover: { light: PALETTE.glint, dark: PALETTE.glint },
  "on-hover": { light: PALETTE.earth, dark: PALETTE.earth },
  /** The parent's boundary: the text colour. */
  parent: { light: PALETTE.earth, dark: PALETTE.clouds },
  /** Siblings and the ground tint: the palette's skies, and darkSkies in the dark scheme, a step off the background in both. */
  sibling: { light: PALETTE.skies, dark: PALETTE.darkSkies },
  /** Text on the sibling tint. */
  "on-sibling": { light: PALETTE.earth, dark: PALETTE.clouds },
  line: { light: PALETTE.line, dark: PALETTE.lineDark },
};

const declarations = (scheme: Scheme, format: "hex" | "oklch") =>
  Object.entries(MAP_COLOURS).map(([name, c]) => `--map-${name}:${c[scheme][format]}`).join(";");

/**
 * The definitions, for `selector` (`:root` on pages, `svg` in a standalone map): sRGB first, then the palette's own
 * oklch where the browser has it. `auto` follows `prefers-color-scheme`; `light` and `dark` are fixed.
 */
export function mapVariables(selector: string, scheme: Scheme | "auto" = "auto"): string {
  const block = (s: Scheme) => `${selector}{${declarations(s, "hex")}}@supports (color: oklch(0% 0 0)){${selector}{${declarations(s, "oklch")}}}`;
  return scheme === "auto" ? `${block("light")}@media (prefers-color-scheme: dark){${block("dark")}}` : block(scheme);
}

/** The classes of the map markup, in the variables. */
export const MAP_RULES = [
  [".bg", "fill:var(--map-bg)"], [".sea", "fill:var(--map-sea)"], [".land", "fill:var(--map-bg);stroke:none"], [".coast", "fill:none;stroke:var(--map-ink);stroke-width:1.2;stroke-linejoin:round;pointer-events:none"], [".k", "fill:var(--map-ink)"], [".m", "fill:var(--map-muted)"],
[".ink", "stroke:var(--map-ink)"], [".rule", "stroke:var(--map-ink)"],
  [".t", "fill:var(--map-ink)"], [".ts", "fill:var(--map-on-sibling)"], [".on", "fill:var(--map-on-selected)"],
  [".sel", "fill:var(--map-selected);stroke:none"], [".sl", "fill:none;stroke:var(--map-selected-line);pointer-events:none"],
  [".par", "stroke:var(--map-parent)"],
  [".ch", "stroke:var(--map-bg)"],
  [".sb", "fill:var(--map-sibling);stroke:var(--map-line)"],
  [".ot", "fill:var(--map-bg);stroke:var(--map-line)"],
  ["a:hover path,a:focus-visible path,a:hover use,a:focus-visible use", "fill:var(--map-hover);fill-opacity:1;stroke-width:1.4"],
  [".dot", "fill:var(--map-selected-line);stroke:var(--map-bg)"],
].map(([selector, rule]) => `${selector}{${rule}}`).join("");

/** Stroke widths in px of the map (`w6` is 0.6): the page's `--u` is metres per px, so a line is the same on every map whatever its scale. */
export const SPRITE_RULES = [
  ["svg use", "stroke-linejoin:round;fill-rule:evenodd"],
  [".w6", "stroke-width:calc(var(--u)*.6)"],
  [".w10", "stroke-width:calc(var(--u)*1)"],
  [".w20", "stroke-width:calc(var(--u)*2)"],
  [".coast", "stroke-width:calc(var(--u)*1.2)"],
  [".ch", "fill:#000;fill-opacity:0"],
  [".par", "fill:none"],
  ["a:hover use,a:focus-visible use", "stroke-width:calc(var(--u)*1.4)"],
].map(([selector, rule]) => `${selector}{${rule}}`).join("");

/** The `<style>` content of a map: its own definitions when standalone, only the rules when a page defines the variables. */
export const mapStyle = (embedded: boolean, scheme: Scheme | "auto" = "auto"): string => `${embedded ? "" : mapVariables("svg", scheme)}${MAP_RULES}`;

/** For resvg: each `var(--map-name)` or `var(--map-name, fallback)` becomes the hex of `scheme`. Unknown names are a bug. */
export function resolveVars(svg: string, scheme: Scheme = "light"): string {
  return svg.replace(/var\(--map-([a-z-]+)(?:\s*,[^)]*)?\)/g, (_, name: string) => {
    const colour = MAP_COLOURS[name];
    if (colour === undefined) throw new Error(`unknown map colour --map-${name}`);
    return colour[scheme].hex;
  });
}
