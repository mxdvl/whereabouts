# Place maps: decision record

[Pull request 38](https://github.com/mxdvl/whereabouts/pull/38), which closes
[issue 37](https://github.com/mxdvl/whereabouts/issues/37). The code is in `src/place-map/`; the rules are in
[GLOSSARY.md](../../../GLOSSARY.md#marker) and the README.

## What was wrong

The first maps had labels colliding with dots and each other, overplotted postcodes, nine hard-to-tell sector colours,
faint shading, and a view stretched by a few far-off postcodes.

## What was considered

Five proposals, each rendered for a district, an area, a sector, an authority, a region and a nation, light and dark:

- **A. Numbered markers** tied to the page's list; no names on the map.
- **B. Density grid**: hexagons of postcode density in one hue.
- **C. Small multiples**: one small single-ink map per item.
- **D. Quiet dots**: soft shaded wards, small dots, only the busiest names.
- **B+A**: B's hexagons with A's numbers.

## What was chosen, and why

**A, for every level.** It works at every level, nothing collides because there are no names, every place is a link, it reads
in greyscale and it costs the least (BN in 6 ms before markers, about 100 ms for the whole page).

The human's rules, which changed A:

1. "The dots/markers should match the district or sector perfectly. If it's more than a single character make it a pill (so BN1
   is 1 in BN, EC1A is 1A in EC)." A marker is the place's **identity**, not its position in a list: BN1 is `1`, BN41 is `41`,
   EC1A is `1A`, a sector's is its last digit, an area's is its code. Wards, authorities, regions and nations have no code, so
   they keep their position. One character is a circle, more is a pill of the same height. The page's list prints the same marker
   before each item.
2. Postcode dots are tiny, unlabelled and not links. Places that have a name (ward, sector, district, authority) are links.
3. Real boundaries only: no invented boundary for areas, districts or sectors.
4. The view is the central 97% of the postcodes (`EXTENT_TRIM`, 1.5% each end), with a note of how many fall outside.

Collisions (BN has 36 districts along the coast): markers are placed biggest first, each at its true position if free, otherwise at the
nearest free place found by walking outwards in 3 px rings, with a thin leader and a dot at the true position. Deterministic.

The key: one sentence where markers carry codes. Where they are positions, a standalone map (the PNG of an MCP tool) carries a compact
numbered key and a page does not, because its list is the key. So PNGs for MCP tools may carry a key.

Not chosen: B (no sectors, needs postcodes, so not for nations or regions), C (big, small panels), D (dense centres blob, hides names).

## Recovering the alternatives

They are not in the tree. The tag `design/maps-alternatives` has everything, including the gallery, its generator and the full write-up:

```sh
git show design/maps-alternatives:docs/design/maps/README.md
git worktree add ../whereabouts-wt/design-maps design/maps-alternatives
cd ../whereabouts-wt/design-maps && mise run design:maps   # regenerates docs/design/maps/index.html
```
