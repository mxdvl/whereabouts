/**
 * What a marker says. A marker is the place's identity where the place has a code, and its
 * position in the page's list where it has none (GitHub issue 37, pull request 38):
 *
 *   postcode area      its code, `BN`, `EC`
 *   postcode district  the code without the area letters: `BN1` is `1`, `BN41` is `41`, `EC1A` is `1A`
 *   postcode sector    the last digit: `BN1 1` is `1`, `BN1 9` is `9`
 *   anything else      its place in the list, `1`, `2`, `3`, in the page's order
 *
 * One character is drawn as a circle, more as a pill. The page's list and the map both ask here,
 * so the two can never disagree. Pure.
 */
import type { Level, Link, Plural } from "../places.ts";

/** The leading letters of a code: the postcode area. `EC1A` gives `EC`. */
export const areaLetters = (code: string): string => /^[A-Z]+/.exec(code)?.[0] ?? "";

/** The label of one item of a list: its identity when the code tells, otherwise `position`, counted from 1. */
export function markerLabel(item: Readonly<{ level: Level; code: string }>, position: number): string {
  switch (item.level) {
    case "area": return item.code;
    case "district": return item.code.slice(areaLetters(item.code).length);
    case "sector": return item.code.slice(-1);
    default: return String(position);
  }
}

/** Does this level's marker say the place's code (so the label is not its position)? */
export const isIdentity = (level: Level): boolean => level === "area" || level === "district" || level === "sector";

/** Which list on a page the map numbers: the plural key under `contains`, given the lists the page has. */
export function markedKey(level: Level, contains: Readonly<Partial<Record<Plural, readonly Link[]>>>): Plural | undefined {
  switch (level) {
    case "nation": return contains.regions === undefined ? "authorities" : "regions";
    case "region": return "authorities";
    case "authority": return "wards";
    case "area": return "districts";
    case "district": return "sectors";
    case "sector": return "wards";
    default: return undefined;
  }
}

/** Marker geometry in px: a circle of radius `r` for one character, a pill of the same height as wide as the text for more. */
export const MARKER_R = 9;
/** The text size that fits a marker of radius `r`. */
export const markerFont = (r: number): number => (r >= 9 ? 11 : r >= 8 ? 10 : 9);
export const markerWidth = (label: string, r: number = MARKER_R): number => (label.length <= 1 ? 2 * r : Math.ceil(label.length * markerFont(r) * 0.62 + r + 2));
