/** What the ladder presentations share: the interface, a link with its quantity, level words. Pure. */
import { html, type Html } from "../html.ts";
import type { Level } from "../places.ts";
import type { Ladder, Node } from "./model.ts";

/** A way of presenting the ladder. Pure; none is the default until the human chooses. */
export type LadderStyle = Readonly<{ id: "L1" | "L2" | "L3"; name: string; css: string; render: (ladder: Ladder) => Html }>;

export const LEVEL_WORD: Readonly<Record<Level, readonly [string, string]>> = {
  nation: ["nation", "nations"], region: ["region", "regions"], authority: ["local authority", "local authorities"], ward: ["ward", "wards"],
  area: ["postcode area", "postcode areas"], district: ["postcode district", "postcode districts"], sector: ["postcode sector", "postcode sectors"], postcode: ["postcode", "postcodes"],
};
export const word = (level: Level, n = 1): string => LEVEL_WORD[level][n === 1 ? 0 : 1];
export const upper = (s: string): string => `${s[0]!.toUpperCase()}${s.slice(1)}`;
export const number = (n: number): string => n.toLocaleString("en-GB");

/** `— 65 postcodes` in muted text, singular for one; empty when the node holds nothing worth saying. No parentheses. */
export const amount = (node: Node): Html =>
  node.count === undefined ? html`` : html` <span class="muted">— ${number(node.count)} ${node.count === 1 ? (node.unit ?? "").replace(/ies$/, "y").replace(/s$/, "") : (node.unit ?? "")}</span>`;

/** The link to a place. A sector's two dots are decoration; its name is read whole. */
export const placeLink = (node: Node): Html => html`<a href="${node.place.path}" aria-label="${node.place.name}">${node.text}</a>`;

/** `This ward`: the subject without repeating its name, which is the page's heading. */
export const thisPlace = (level: Level): string => `This ${word(level)}`;

/** Every node of a forest at each depth: `[[roots], [their children], ...]`. */
export const byDepth = (forest: readonly Node[]): readonly (readonly Node[])[] => {
  const rows: Node[][] = [];
  const walk = (nodes: readonly Node[], depth: number): void => { for (const n of nodes) { (rows[depth] ??= []).push(n); walk(n.children, depth + 1); } };
  walk(forest, 0);
  return rows;
};
