/**
 * Example URLs listed on the root page (HTML and plain text). Every one must
 * resolve: a test follows them all, so the landing page cannot list dead links.
 */
export type Example = Readonly<{ path: string; label: string; note: string }>;

export const EXAMPLES: readonly Example[] = [
  { path: "/postcodes/E15-2GW", label: "E15 2GW", note: "a postcode: its ward, location, links and a map" },
  { path: "/postcodes/SW1A-1AA", label: "SW1A 1AA", note: "another postcode, in central London" },
  { path: "/postcodes/CF10-3AE", label: "CF10 3AE", note: "a Welsh postcode, in Cardiff" },
  { path: "/wards/E05009374", label: "Hackney Wick", note: "a ward page: map and neighbouring wards, each a link" },
  { path: "/nations", label: "Nations", note: "browse down from England or Wales: regions, authorities, wards" },
  { path: "/areas", label: "Postcode areas", note: "browse down from E, EC, SW...: districts, sectors, postcodes" },
  { path: "/authorities/E09000012", label: "Hackney", note: "a local authority: its wards, neighbouring authorities and postcode districts" },
  { path: "/districts/E9", label: "E9", note: "a postcode district: its sectors, wards and authorities" },
  { path: "/sectors/E9-5", label: "E9 5", note: "a postcode sector: its postcodes and wards" },
  { path: "/search?q=Hackney%20Wick", label: "search: Hackney Wick", note: "a name with one match goes straight to the ward" },
  { path: "/search?q=Abbey", label: "search: Abbey", note: "a name shared by many wards lists them all" },
];

/** The same pages as JSON for scripts, by asking with an `Accept` header. */
export const jsonExample = (origin: string): string =>
  `curl -H 'accept: application/json' ${origin}${EXAMPLES[0]!.path}`;
