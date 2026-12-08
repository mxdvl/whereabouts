# Place maps: decision record

[Pull request 38](https://github.com/mxdvl/whereabouts/pull/38) implements the place-page presentation for [issue 37](https://github.com/mxdvl/whereabouts/issues/37).

Administrative maps retain real ward, authority, region and nation outlines, with collision-aware names and links. The rejected identity circles and pills have been removed from maps and lists.

Postal geography has no published area, district or sector boundary. The chosen replacement is OA21 grouping: assign every Output Area to the sector holding most of its live postcodes (alphabetical first on a tie), union OAs to sectors, sectors to districts, and districts to areas. It is approximate where an OA straddles postal sectors. Sector maps will show their OA shapes and tiny unlabelled, unclickable postcode dots; district and area maps will show shapes only.

The shapes are built by `mise run data -- postal` into one tiered shared-arc topology, `data/postal.topo.json` (sectors, districts, areas and land over the same arcs; each map draws every level at one tier). There are no interim dots, invented boundaries or markers. See [the ladder decision](../ladder/README.md) for the page hierarchy and the required caption.

## Map style (`feat/map-style`)

Every administrative map (nation, region, authority, ward; the postal ones too) follows the same roles: the selected place is filled `oklch(21% 0.086 207)` with an orange boundary; its parent's boundary is dashed in the text colour; its children are outlined in the border colour; all its siblings are a filled ground tint; everything else is a hairline. Colours are `--map-*` custom properties defined once from the palette (`src/map-style.ts`); `toPng` swaps each `var()` for the hex of the scheme. Compare: `mise run design:maps`, [index.html](index.html).
