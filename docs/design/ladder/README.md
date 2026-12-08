# Place ladder decision

The published place hierarchy is a native, keyboard-accessible HTML `<details>` tree: no client JavaScript. Its summary contains a link (navigation) and otherwise toggles its branch. The first level opens by default; deeper levels open when the whole tree has at most 25 nodes, or while each preceding level has one child. Counts are muted text after an em dash. A sector is displayed as `HP10 8··`: the dots mean postcode-unit suffixes.

There are two slices: administrative (`nation → region → authority → ward`) and postal (`area → district → sector → postcode`). A ward or authority has one **Related postcodes** tree; postal pages and postcode units have **Related administrative areas**. The page title is the subject, never repeated as a heading.

Postal boundaries are OA21 groupings (`data/postal.topo.json`): assign an OA to its majority live-postcode sector (alphabetical tie break), union OAs into sectors, sectors into districts, and districts into areas. They are approximate at sector edges. There are no marker pills or interim dots: all postal maps use those area shapes and only a sector map shows tiny unlinked postcode dots.
