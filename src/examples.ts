/**
 * Example URLs listed on the root page (HTML and plain text). Every one must
 * resolve: a test follows them all, so the landing page cannot list dead links.
 */
export type Example = Readonly<{ path: string; label: string; note: string }>;

export const EXAMPLES: readonly Example[] = [
  { path: "/postal/e15-2gw", label: "E15 2GW", note: "a postcode: its ward, location, links and a map" },
  { path: "/postal/sw1a-1aa", label: "SW1A 1AA", note: "another postcode, in central London" },
  { path: "/postal/cf10-3ae", label: "CF10 3AE", note: "a Welsh postcode, in Cardiff" },
  { path: "/administrative/E05009374", label: "Hackney Wick", note: "a ward page: map and neighbouring wards, each a link" },
  { path: "/administrative", label: "Nations", note: "browse down from England or Wales: regions, authorities, wards" },
  { path: "/postal", label: "Postcode areas", note: "browse down from E, EC, SW...: districts, sectors, postcodes" },
  { path: "/administrative/E09000012", label: "Hackney", note: "a local authority: its wards, neighbouring authorities and postcode districts" },
  { path: "/postal/e9", label: "E9", note: "a postcode district: its sectors, wards and authorities" },
  { path: "/postal/e9-5", label: "E9 5", note: "a postcode sector: its postcodes and wards" },
  { path: "/search?q=BN", label: "search: BN", note: "a postcode area, and the ward Shobnall, which contains bn" },
  { path: "/search?q=Brighton", label: "search: Brighton", note: "a name: the local authority and the wards that start with it or contain it" },
  { path: "/search?q=Cardiff", label: "search: Cardiff", note: "a name that matches only a local authority goes straight to it" },
  { path: "/search?q=BN1", label: "search: BN1", note: "a postcode district and its siblings BN10, BN11...; the sectors under BN1 are not listed" },
  { path: "/search?q=E9%205", label: "search: E9 5", note: "part of a postcode: one sector, so straight to it" },
  { path: "/search?q=Hackney%20Wick", label: "search: Hackney Wick", note: "a name with one match goes straight to the ward" },
  { path: "/search?q=Abbey", label: "search: Abbey", note: "a name shared by many wards lists them all" },
];

/** The same pages as JSON for scripts, by asking with an `Accept` header. */
export const jsonExample = (origin: string): string =>
  `curl -H 'accept: application/json' ${origin}${EXAMPLES[0]!.path}`;
