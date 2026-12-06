# Place maps: decision record

[Pull request 38](https://github.com/mxdvl/whereabouts/pull/38) implements the place-page presentation for [issue 37](https://github.com/mxdvl/whereabouts/issues/37).

Administrative maps retain real ward, authority, region and nation outlines, with collision-aware names and links. The rejected identity circles and pills have been removed from maps and lists.

Postal geography has no published area, district or sector boundary. The chosen replacement is OA21 grouping: assign every Output Area to the sector holding most of its live postcodes (alphabetical first on a tie), union OAs to sectors, sectors to districts, and districts to areas. It is approximate where an OA straddles postal sectors. Sector maps will show their OA shapes and tiny unlabelled, unclickable postcode dots; district and area maps will show shapes only.

OA21 boundaries have not yet been approved for download. Until then `postalMap` is the single explicit extension point and returns no map: there are no interim dots, invented boundaries or markers. See [the ladder decision](../ladder/README.md) for the page hierarchy and the required caption.
