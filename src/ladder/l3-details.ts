/** Collapsible, keyboard-native ladder. Links navigate; the remaining summary toggles. */
import { html, type Html } from "../html.ts";
import { amount, number, placeLink, upper, word, type LadderStyle } from "./common.ts";
import type { Ladder, Node } from "./model.ts";

const branch = (node: Node): Html =>
  node.children.length === 0
    ? html`<li class="leaf">${placeLink(node)}${amount(node)}</li>`
    : html`<li><details><summary>${placeLink(node)}${amount(node)}</summary>${forest(node.children)}</details></li>`;

/** Everything starts collapsed: nothing on a place page is a selected branch. The tree is a plain unordered list without bullets or numbers (the human chose this); nesting shows as indent plus a left border (see `LADDER_CSS`). */
const forest = (nodes: readonly Node[]): Html => html`<ul>${nodes.map(branch)}</ul>`;

/** Plain CSS, no script: each nested `ul` adds one step of left padding, so the depth is visible at a glance. */
export const LADDER_CSS = `.ladder ul { list-style: none; margin: .25rem 0; padding-left: 0; } .ladder ul ul { margin: .15rem 0 .15rem .4rem; padding-left: 1rem; border-left: 2px solid var(--border, currentColor); } .ladder li.leaf { padding-left: 1.1rem; } .ladder summary { cursor: pointer; } .ladder summary:focus-visible { outline: 3px solid var(--focus); }`;

export const L3: LadderStyle = {
  id: "L3",
  name: "Collapsible tree",
  css: LADDER_CSS,
  render: (ladder: Ladder) => {
    return html`<div class="ladder">
${ladder.children.length === 0 ? "" : html`<h2>${upper(word(ladder.childrenLevel!, ladder.children.length))}</h2>${forest(ladder.children)}`}
${ladder.showing === undefined ? "" : html`<p>Showing the first ${number(ladder.showing.shown)} of ${number(ladder.showing.total)} postcodes.</p>`}
${ladder.related === undefined ? "" : html`<h2>${ladder.related.title}</h2>${forest(ladder.related.tree)}`}
</div>`;
  },
};
