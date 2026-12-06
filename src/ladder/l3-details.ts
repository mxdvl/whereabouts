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
  ? html`<div class="leaf">${placeLink(node)}${amount(node)}</div>`
  : html`<details${depth < open ? html` open` : ""}><summary>${placeLink(node)}${amount(node)}</summary>${node.children.map((child) => branch(child, depth + 1, open))}</details>`;

export const L3: LadderStyle = {
  id: "L3", name: "Collapsible tree",
  css: `.ladder details { margin: .1rem 0 .1rem 1.1rem; } .ladder summary { cursor: pointer; margin-left: -1.1rem; padding: .1rem 0; } .ladder summary:focus-visible { outline: 3px solid var(--focus); } .ladder .leaf { margin: .1rem 0 .1rem 1.1rem; }`,
  render: (ladder: Ladder) => {
    const ownOpen = openDepth(ladder.children);
    const relatedOpen = openDepth(ladder.related?.tree ?? []);
    return html`<div class="ladder">
${ladder.children.length === 0 ? "" : html`<h2>${upper(word(ladder.childrenLevel!, ladder.children.length))}</h2>${ladder.children.map((node) => branch(node, 0, ownOpen))}`}
${ladder.showing === undefined ? "" : html`<p>Showing the first ${number(ladder.showing.shown)} of ${number(ladder.showing.total)} postcodes. <a href="${ladder.showing.narrower}">Show this sector</a></p>`}
${ladder.related === undefined ? "" : html`<h2>${ladder.related.title}</h2>${ladder.related.tree.map((node) => branch(node, 0, relatedOpen))}`}
</div>`;
  },
};
