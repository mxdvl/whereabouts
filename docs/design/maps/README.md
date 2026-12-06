# Place maps: alternative designs

Proposals for [pull request 38](https://github.com/mxdvl/whereabouts/pull/38), which closes
[issue 37](https://github.com/mxdvl/whereabouts/issues/37). The human looked at the current maps and
found them unreadable. **None of these is the default**: the current maps stay as they are until you choose.

Open [`index.html`](index.html) (straight from disk, no server): every design, light and dark, for the
district BN1, the area BN, the sector BN1 1, the authority Brighton and Hove, the region South East, the
nation England, and for contrast a ward (Hackney Wick), which keeps its own map. Regenerate with
`mise run design:maps` (offline, about 7 seconds). Click a map for its SVG, which follows the page theme.

Code: `src/render-places-alt/` (one file per design, `index.ts` is the common interface:
`render(input, { scheme: "light" | "dark" | "auto", embedded })` returns an SVG string, pure and deterministic;
`altInputFor(geo, place)` builds the input once for all of them). Tests: `src/render-places-alt.test.ts`.

## What was wrong, and what every alternative does about it

| Problem | What every alternative does |
| --- | --- |
| 1. Names collide with dots and each other; faint context labels have low contrast | Names are placed by a collision search: the anchor first, then further out with a leader line, taking the spot that crosses the fewest dots or cells and no other name. If there is no clear spot the name is hidden, never cut through. The faint context labels are gone: the surroundings are hairlines with no names (they were not links). Text is the page's ink on the page's background, or its muted colour (4.5:1 or better), with a halo in the background colour. |
| 2. Overplotting; nine hues; colour is the only code | No design uses hue to carry information. Postcodes are one ink, small, snapped to a pixel grid (A, D), or counted into hexagons (B), or shown a sector at a time (C). Sectors are told apart by number (A, C), by panel (C), or not on the map (B, D: the list does it). |
| 3. Three layers compete; the lowest shading step vanishes | At most two encodings per map. Every colour ramp is lightness-ordered, one hue, and tested: the faintest density step is at least 1.8:1 against the background and each step differs from the last (see the contrast test). Ward boundaries are hairlines at 3:1. |
| 4. Stray postcodes zoom the map out | The view is the central 97% of postcodes by easting and by northing (1.5% trimmed from each end), padded 7%. The note under the map says how many fall outside, for BN1 `21 of 1,578 postcodes lie outside it`. A number whose place is outside the view is listed in the note. |
| 5. The legend mixes things and counts wards per bin; the title is a bare code | One key per map, one scale: a stepped bar with its smallest and largest value and what is counted. No "N wards per bin". The header is the title, then a context line (`In Brighton and Hove, Lewes and Mid Sussex · 1,578 postcodes`), then the vintage. |

Everywhere: every place is a link with a tooltip (`<title>`) and an `aria-label`; the SVG has `<title>` and `<desc>`
(`aria-labelledby`, `aria-describedby`; `role="group"`, not `img`, so the links stay reachable); quantities are
`Name — 65 postcodes`; numbered lists are numbered; no parentheses around numbers (tested).
The ids `mt`, `md`, `mf`, `mo`, `pc`, `pg` are used inside the SVG, fine for one map per page.

Light and dark come from one stylesheet of classes (`prefers-color-scheme`), as the current maps do. A fixed
`light` or `dark` scheme is available for PNGs. Contrast ratios are in the test, not by eye.

## The alternatives

Sizes and times below are for the heaviest case, the area BN with 22,566 postcodes (SVG bytes, gzipped in
brackets is avoided here: gzip is given after a slash). Time is the render of the SVG on a warm process, **excluding**
building the input (about 80 ms for BN, mostly projecting 22,566 postcodes to metres), so the whole map is under
the 150 ms budget at 90 to 100 ms. The current design for BN is 71 KB / 20 KB gzipped and about 14 ms, because it
draws at most 2,000 sampled dots.

### A. Numbered markers

The list on the page is numbered; the map carries the same number where the place is (in the ward, at the
middle of a sector's postcodes, at the middle of a district's postcodes), and the list carries the names. No names
on the map, so there is nothing to collide. Postcodes are quiet single-ink dots, boundaries hairlines.

- Good: the page's own rule (counting by numbers) becomes the map's; works at every level; immune to name collisions;
  every marker and boundary is a link; reads in greyscale; the numbers survive any theme.
- Bad: you have to look from the map to the list and back; a standalone PNG has no list, so it carries a numbered key
  under the map, which takes a third of the room for 64 items (six columns, names cut with an ellipsis); markers crowd where
  places are small (leader lines fix overlap, not density); it does not show how sectors overlap or spread, only where each is centred.
- 1 extent: trimmed. 2 labels: none; markers nudged clear. 3 legend: one line, `Numbers match the list of sectors`.
- BN: 139 KB / 32 KB gzipped, 6 ms. BN1: 42 KB, 8 ms.

### B. Density grid

Postcodes are counted in hexagons of a round size in metres (150 m across for BN1, 1.5 km for BN), shaded in one
sequential hue by the square root of the count. No overplotting, no invented boundary (the hexagons are a measuring
grid, and the note says so), readable at any count, lightness carries the value. Real boundaries are hairline links
over it; the busiest wards are named.

- Good: the most honest view of where postcodes are; best on dense and big areas (BN, 22,566 postcodes in 47 KB); small SVG;
  no colour categories at all; the legend is a single scale.
- Bad: no sectors (the colour is spent on density), so on its own it does not answer "which sector is where"; hexagons
  hide individual postcodes (so for a sector of 132 postcodes it is a thin view); it needs postcodes, so it is **not applicable** to
  nations, regions and authorities, where the gallery says so.
- 1 extent: trimmed. 2 labels: the ten busiest, away from filled hexagons, leaders when moved. 3 legend: six steps, `1` to the maximum, with the hexagon size.
- BN: 47 KB / 9 KB gzipped, 9 ms. BN1: 50 KB, 10 ms.

### C. Small multiples

One small map per item of the list (nine sectors, 36 districts, 9 regions, the wards of an authority), all on the same
extent and in a single ink: the item's own postcodes (or its own area) dark, everything else pale. A larger overview
with the same numbers sits top left. Each panel is a link to its page; its caption is the number, the name and
the count.

- Good: the only design that shows each sector's spread and compares them without matching colours; works for areas as an
  atlas of locators (England: nine regions, each in ink); captions are real names, so a PNG stands alone.
- Bad: small: panels are 70 to 180 px, so fine detail is lost; it uses the whole canvas; above about 60 items (the South East's 64 authorities) it
  falls back to the overview with a numbered key and says so; the most space of all for the least data on a tiny place.
- 1 extent: trimmed, the same for every panel. 2 labels: none on the maps, captions cut to fit with one format for all. 3 legend: two samples, `postcodes of the sector shown, pale for the rest`.
- BN: 118 KB / 26 KB gzipped, 15 ms (36 panels share one outline path and one pale-dot path through `use`). BN1: 83 KB, 8 ms.

### D. Quiet dots

The current idea, done properly: wards shaded in five soft steps of one hue, postcodes as small single-ink dots, and nothing
else. The view is trimmed, only the busiest wards are named and each where it crosses the fewest dots, with a
leader line when moved. Where nothing is counted (authority, region, nation) it names the largest areas.

- Good: the closest to what the page has now, so the smallest change; shows the real shape of the built-up area as dots; the scale is
  one continuous-looking bar with its minimum and maximum; compact (BN1: 36 KB).
- Bad: it is still dots, so very dense places (the centre of BN) blob together even snapped to a 2 px grid; sectors are no longer
  distinguished (that was the unreadable part); it hides about half the ward names to keep them clear (the note says how many).
- 1 extent: trimmed. 2 labels: the eight busiest, collision-searched, leaders. 3 legend: ward shading with min and max, and one dot sample.
- BN: 81 KB / 22 KB gzipped, 9 ms. BN1: 36 KB, 9 ms.

### B+A, a combination (not a fifth design)

B's hexagons with A's numbers at the sectors' centres. In the gallery as `B+A`; it is there to show the recommendation
below, not to add a choice.

## Recommendation

**Use B (density grid) for places made of postcodes, with A's numbers on top, and A for places made of areas. Keep C as the
sector comparison.** My reasons:

1. B is the only one that is honest and readable at every count: BN's 22,566 postcodes and a sector's 132 both read, in 47 KB.
   The current design cannot, which is the human's complaint.
2. B does not tell sectors apart, but A's numbers do, and they are the numbers of the list the page already shows: `B+A` answers where the postcodes are, how many,
   and where each sector is, with no hue.
3. For nations, regions and authorities there are no postcodes to count, and A's numbered areas (clean, nothing collides, links) are the clearest
   thing here; its cost is the key a PNG needs.
4. C is the best way to compare sectors or districts, but it is big. I would not draw it on every page: offer it on district and area pages
   as a second figure, or only when asked.
5. D is the safest if you want the smallest change, and it is a fair improvement, but dots are still dots in a dense centre.

Concretely: nation, region, authority: **A**. Area, district, sector: **B+A**. Ward and postcode: unchanged. Optionally a **C** figure for area and district.
If you want a single design for all levels, A is the one that works at all of them.

## For you to decide

- Which of A, B, B+A, C, D (or the combination above) becomes the default.
- Whether a PNG (the MCP tools' answer) may carry a numbered key, as A does, or must carry names on the map, which is C or D.
- Whether the trimmed extent is right: 1.5% from each end is a guess. A number left outside the view is named in the note.
