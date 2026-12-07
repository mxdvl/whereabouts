/**
 * Runtime-agnostic domain queries. No MCP, no HTML, no PNG: plain structured
 * results (the shape of the tools' `structuredContent`) plus the map SVG.
 * Both the MCP server and the HTTP pages are thin wrappers over these.
 *
 * Postcode area / district / sector lookups (issue #22) belong here too, as
 * further functions of the same shape: `{ structured, svg? }`.
 */
import { toBng } from "./bng.ts";
import { WardCode } from "./codes.ts";
import { pathFor } from "./places.ts";
import { parsePostcode, postcodeParts, type Postcode, type PostcodeLookup } from "./postcode.ts";
import { renderNeighbourMap, type MapArea } from "./render.ts";
import type { Ward } from "./ward.ts";
import type { Outlines } from "./outlines.ts";
import type { Bounds, WardIndex } from "./wards.ts";

export const MAX_CANDIDATES = 25;

/** Rendering the map costs CPU; JSON callers pass `{ svg: false }`. */
export type MapOptions = Readonly<{
  svg?: boolean;
  /** The page shows the title and attribution itself, so the map leaves them out. */
  embedded?: boolean;
  /** For the boundary of the ward's local authority, drawn as its parent. */
  outlines?: Outlines | undefined;
}>;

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

type Resolution =
  | Readonly<{ status: "found"; ward: Ward }>
  | Readonly<{ status: "ambiguous"; matches: readonly Ward[] }>
  | Readonly<{ status: "notFound" }>;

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

/** Every other ward that overlaps the part of the plane the map shows (the ward, its neighbours and the rest of its authority are drawn separately). */
function surroundings(index: WardIndex, ward: Ward, visible: Bounds): readonly MapArea[] {
  const drawn = new Set<string>([ward.code, ...ward.neighbours, ...index.wards.filter((w) => w.lad === ward.lad).map((w) => w.code)]);
  return index.intersecting(visible).filter((other) => !drawn.has(other.code)).map((other) => ({ name: other.name, outline: index.outline(other.code).geometry }));
}

/** What the ward map says besides the ward: its neighbours (tinted when in the same authority), the rest of the authority's wards, and the authority's boundary. */
function placeOf(index: WardIndex, ward: Ward, outlines: Outlines | undefined): Readonly<{ neighbours: readonly MapArea[]; siblings: readonly MapArea[]; parent?: MapArea }> {
  const area = (w: Ward, sibling: boolean): MapArea => ({ name: w.name, outline: index.outline(w.code).geometry, href: pathFor("ward", w.code), sibling });
  const neighbours = ward.neighbours.map((code) => index.get(code)).filter((w) => w !== undefined).map((w) => area(w, w.lad === ward.lad));
  const siblings = index.wards.filter((w) => w.lad === ward.lad && w.code !== ward.code).map((w) => area(w, true));
  const shape = outlines?.get("authority", ward.lad);
  return { neighbours, siblings, ...(shape === undefined ? {} : { parent: { name: ward.ladName, outline: shape.outline } }) };
}

export type NeighbourResult = Readonly<{ structured: WardResult; svg?: string }>;

/** A ward, its neighbours and the map of both. `svg` is present only when found and not opted out. */
export function neighbouringWards(index: WardIndex, query: string, authority?: string, { svg: withSvg = true, embedded = false, outlines }: MapOptions = {}): NeighbourResult {
  const resolution = resolve(index, query, authority);
  if (resolution.status !== "found") return { structured: unresolved(index, resolution) };

  const { ward } = resolution;
  const provenance = wardProvenance(index);
  const neighbours = ward.neighbours.map((code) => index.get(code)).filter((w) => w !== undefined).map(toWardOut);
  const focus = toWardOut(ward);
  const svg = !withSvg ? undefined : renderNeighbourMap({
    title: `${focus.name}, ${focus.authority}`,
    subtitle: `${neighbours.length} neighbouring ${neighbours.length === 1 ? "ward" : "wards"} · boundaries ${provenance.vintage}`,
    focus: { name: focus.name, outline: index.outline(ward.code).geometry },
    ...placeOf(index, ward, outlines),
    attribution: provenance.attribution,
    context: (visible) => surroundings(index, ward, visible),
    embedded,
  });
  return { structured: { status: "found", ward: focus, neighbours, ...provenance }, ...(svg === undefined ? {} : { svg }) };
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
  structured: PostcodeResult &
    Readonly<{ vintage: Readonly<{ wards: string; postcodes: string }>; attribution: readonly string[] }>;
  svg?: string;
}>;

export const postcodeProvenance = (wards: WardIndex, postcodes: PostcodeLookup) => ({
  vintage: { wards: wards.vintage.toString(), postcodes: postcodes.vintage.toString() },
  attribution: [...new Set([...wards.attribution, ...postcodes.attribution])],
});

/** Where is this postcode (any case or spacing)? */
export function lookupPostcode(wards: WardIndex, postcodes: PostcodeLookup, input: string, { svg: withSvg = true, embedded = false, outlines }: MapOptions = {}): PostcodeAnswer {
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
  if (!ward || !withSvg) return { structured };

  const svg = renderNeighbourMap({
    title: postcode,
    subtitle: `${ward.name}, ${ward.ladName} · wards ${provenance.vintage.wards}, postcodes ${provenance.vintage.postcodes}`,
    focus: { name: ward.name, outline: wards.outline(ward.code).geometry },
    ...placeOf(wards, ward, outlines),
    marker: { label: postcode, position: toBng(latitude, longitude) },
    attribution: provenance.attribution,
    context: (visible) => surroundings(wards, ward, visible),
    embedded,
  });
  return { structured, svg };
}
