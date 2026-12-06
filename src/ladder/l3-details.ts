/** Collapsible, keyboard-native ladder. Links navigate; the remaining summary toggles. */
import { html, type Html } from "../html.ts";
import { amount, byDepth, number, placeLink, upper, word, type LadderStyle } from "./common.ts";
import type { Ladder, Node } from "./model.ts";

/** Open the first level; open lower levels only for a single child or a small tree. */
export function openDepth(forest: readonly Node[], limit = 25): number {
  const levels = byDepth(forest);
  const total = levels.reduce((n, level) => n + level.length, 0);
  if (total <= limit) return levels.length;
  let depth = 1;
  for (let i = 0; i < levels.length - 1 && levels[i]!.length === 1; i++) depth++;
  return depth;
}

const branch = (node: Node, depth: number, open: number): Html => node.children.length === 0
  ? html`<li>${placeLink(node)}${amount(node)}</li>`
  : html`<li><details${depth < open ? html` open` : ""}><summary>${placeLink(node)}${amount(node)}</summary>${forest(node.children, depth + 1, open)}</details></li>`;

/** Siblings are countable, so they are an ordered list; nested lists indent one step further per level (see `LADDER_CSS`). */
const forest = (nodes: readonly Node[], depth: number, open: number): Html => html`<ol>${nodes.map((node) => branch(node, depth, open))}</ol>`;

/** Plain CSS, no script: each nested `ol` adds one step of left padding, so the depth is visible at a glance. */
export const LADDER_CSS = `.ladder ol { margin: .25rem 0; padding-left: 1.75rem; } .ladder ol ol { margin: .1rem 0; padding-left: 1.5rem; } .ladder summary { cursor: pointer; } .ladder summary:focus-visible { outline: 3px solid var(--focus); }`;

export const L3: LadderStyle = {
  id: "L3", name: "Collapsible tree",
  css: LADDER_CSS,
  render: (ladder: Ladder) => {
    const ownOpen = openDepth(ladder.children);
    const relatedOpen = openDepth(ladder.related?.tree ?? []);
    return html`<div class="ladder">
${ladder.children.length === 0 ? "" : html`<h2>${upper(word(ladder.childrenLevel!, ladder.children.length))}</h2>${forest(ladder.children, 0, ownOpen)}`}
${ladder.showing === undefined ? "" : html`<p>Showing the first ${number(ladder.showing.shown)} of ${number(ladder.showing.total)} postcodes.</p>`}
${ladder.related === undefined ? "" : html`<h2>${ladder.related.title}</h2>${forest(ladder.related.tree, 0, relatedOpen)}`}
</div>`;
  },
};
