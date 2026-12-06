/** The production ladder is a native `<details>` tree: no client JavaScript. */
import { L3 } from "./l3-details.ts";
import type { Geography, Place } from "../places.ts";
import { ladderOf } from "./model.ts";

export function renderLadder(geo: Geography, target: Place) {
  return L3.render(ladderOf(geo, target));
}

export { LADDER_CSS, openDepth } from "./l3-details.ts";
export { ladderOf, type Ladder, type Node } from "./model.ts";
