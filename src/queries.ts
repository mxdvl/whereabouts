/**
 * Runtime-agnostic domain queries. No MCP, no HTML, no maps: plain structured results (the shape of the tools'
 * `structuredContent`), from names, neighbours and the postcode files only. This runs in the Worker (10 ms of CPU, no
 * geometry); maps are drawn at build time (`place-maps.ts`). Both the MCP server and the HTTP pages wrap these.
 */
import { WardCode } from "./codes.ts";
import { parsePostcode, postcodeParts, type Postcode, type PostcodeLookup } from "./postcode.ts";
import type { Ward } from "./ward.ts";
import type { WardIndex } from "./wards.ts";

export const MAX_CANDIDATES = 25;

export type WardOut = Readonly<{
  code: string;
  name: string;
  nameCy?: string;
  authority: string;
  authorityCode: string;
}>;

export type WardProvenance = Readonly<{ vintage: string; attribution: readonly string[] }>;

export type WardResult =
  | (WardProvenance & Readonly<{ status: "found"; ward: WardOut; neighbours?: readonly WardOut[] }>)
  | (WardProvenance & Readonly<{ status: "ambiguous"; candidates: readonly WardOut[]; totalCandidates: number }>)
  | (WardProvenance & Readonly<{ status: "notFound" }>);

export const toWardOut = (ward: Ward): WardOut => ({
  code: ward.code,
  name: ward.name,
  ...(ward.nameCy === undefined ? {} : { nameCy: ward.nameCy }),
  authority: ward.ladName,
  authorityCode: ward.lad,
});

export const wardProvenance = (index: WardIndex): WardProvenance => ({
  vintage: index.vintage.toString(),
  attribution: [...index.attribution],
});

type Resolution = Readonly<{ status: "found"; ward: Ward }> | Readonly<{ status: "ambiguous"; matches: readonly Ward[] }> | Readonly<{ status: "notFound" }>;

/** A ward code, or a name optionally narrowed by authority. */
function resolve(index: WardIndex, query: string, authority?: string): Resolution {
  const code = WardCode.safeParse(query.trim().toUpperCase());
  const matches = code.success ? [index.get(code.data)].filter((w) => w !== undefined) : index.search(query, authority);
  const [only, ...rest] = matches;
  if (only === undefined) return { status: "notFound" };
  return rest.length === 0 ? { status: "found", ward: only } : { status: "ambiguous", matches };
}

function unresolved(index: WardIndex, resolution: Exclude<Resolution, { status: "found" }>): WardResult {
  const provenance = wardProvenance(index);
  if (resolution.status === "notFound") return { status: "notFound", ...provenance };
  return {
    status: "ambiguous",
    candidates: resolution.matches.slice(0, MAX_CANDIDATES).map(toWardOut),
    totalCandidates: resolution.matches.length,
    ...provenance,
  };
}

/** Find wards by code or name (English or Welsh), optionally narrowed by authority. */
export function findWard(index: WardIndex, query: string, authority?: string): WardResult {
  const resolution = resolve(index, query, authority);
  if (resolution.status !== "found") return unresolved(index, resolution);
  return { status: "found", ward: toWardOut(resolution.ward), ...wardProvenance(index) };
}

export type NeighbourResult = Readonly<{ structured: WardResult }>;

/** A ward and its neighbours. */
export function neighbouringWards(index: WardIndex, query: string, authority?: string): NeighbourResult {
  const resolution = resolve(index, query, authority);
  if (resolution.status !== "found") return { structured: unresolved(index, resolution) };

  const { ward } = resolution;
  const provenance = wardProvenance(index);
  const neighbours = ward.neighbours
    .map((code) => index.get(code))
    .filter((w) => w !== undefined)
    .map(toWardOut);
  const focus = toWardOut(ward);
  return { structured: { status: "found", ward: focus, neighbours, ...provenance } };
}

export type PostcodeResult =
  | Readonly<{ status: "invalid" }>
  | Readonly<{ status: "notFound"; postcode: Postcode }>
  | Readonly<{
      status: "found";
      postcode: Postcode;
      sector: string;
      district: string;
      area: string;
      ward?: WardOut;
      wardCode?: string;
      location: Readonly<{ latitude: number; longitude: number }>;
      links: Readonly<{ findThatPostcode: string; openStreetMap: string }>;
    }>;

export type PostcodeAnswer = Readonly<{
  structured: PostcodeResult & Readonly<{ vintage: Readonly<{ wards: string; postcodes: string }>; attribution: readonly string[] }>;
}>;

export const postcodeProvenance = (wards: WardIndex, postcodes: PostcodeLookup) => ({
  vintage: { wards: wards.vintage.toString(), postcodes: postcodes.vintage.toString() },
  attribution: [...new Set([...wards.attribution, ...postcodes.attribution])],
});

/** Where is this postcode (any case or spacing)? */
export function lookupPostcode(wards: WardIndex, postcodes: PostcodeLookup, input: string): PostcodeAnswer {
  const provenance = postcodeProvenance(wards, postcodes);
  const postcode = parsePostcode(input);
  if (postcode === undefined) return { structured: { status: "invalid", ...provenance } };
  const record = postcodes.find(postcode);
  if (record === undefined) return { structured: { status: "notFound", postcode, ...provenance } };

  const { latitude, longitude } = record;
  const links = {
    findThatPostcode: `https://findthatpostcode.uk/postcodes/${postcode.replace(" ", "")}.html`,
    openStreetMap: `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`,
  };
  const ward = wards.get(record.ward);
  const structured = {
    status: "found" as const,
    postcode,
    ...postcodeParts(postcode),
    ...(ward ? { ward: toWardOut(ward) } : { wardCode: record.ward }),
    location: { latitude, longitude },
    links,
    ...provenance,
  };
  return { structured };
}
