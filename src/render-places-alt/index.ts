/**
 * The alternative place maps, behind one interface so they can be compared. None is the default
 * (GitHub issue 37, pull request 38): the human chooses.
 */
import { renderNumbered } from "./a-numbered.ts";
import { renderDensity, renderDensityNumbered } from "./b-density.ts";
import { renderMultiples } from "./c-multiples.ts";
import { renderQuiet } from "./d-quiet.ts";
import type { AltInput } from "./model.ts";
import type { Options } from "./kit.ts";

export type { AltInput, Options };
export { altInputFor } from "./model.ts";

export type Alternative = Readonly<{
  id: string;
  name: string;
  /** One line for the gallery. */
  summary: string;
  /** The SVG, or `undefined` when the design does not apply to this input. */
  render: (input: AltInput, options?: Options) => string | undefined;
}>;

export const ALTERNATIVES: readonly Alternative[] = [
  { id: "a", name: "A. Numbered markers", summary: "The same numbers as the page's list; no names on the map.", render: renderNumbered },
  { id: "b", name: "B. Density grid", summary: "Hexagons of postcode density in one colour; no dots, no invented boundary.", render: renderDensity },
  { id: "c", name: "C. Small multiples", summary: "One small single-ink map per item, same extent, each a link; plus an overview.", render: renderMultiples },
  { id: "d", name: "D. Quiet dots", summary: "Soft shaded wards, small single-ink dots, only the busiest names, with leaders.", render: renderQuiet },
  { id: "ba", name: "B+A. Density with numbers", summary: "A combination, not a fifth design: B's hexagons with A's numbers at the sectors' centres.", render: renderDensityNumbered },
];
