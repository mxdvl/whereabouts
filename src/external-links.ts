import { z } from "zod";
import { LadCode, WardCode } from "./codes.ts";
import { formatVintage, MAPIT_VINTAGE, NOMIS_WARD_VINTAGE } from "./vintage.ts";
import type { WardHistory } from "./ward-history.ts";

/** `E92` England, `W92` Wales. See GLOSSARY.md "GSS code". */
export const NationCode = z
  .string()
  .regex(/^[EW]92\d{6}$/)
  .brand<"NationCode">();
export type NationCode = z.infer<typeof NationCode>;

/** The area a link is for. Postcodes keep their existing findthatpostcode and OSM links. */
export const Place = z
  .discriminatedUnion("level", [
    z.object({ level: z.literal("ward"), code: WardCode, name: z.string().optional() }),
    z.object({ level: z.literal("authority"), code: LadCode, name: z.string().optional() }),
    z.object({ level: z.literal("nation"), code: NationCode, name: z.string().optional() }),
  ])
  .readonly();
export type Place = z.infer<typeof Place>;
export type PlaceLevel = Place["level"];

export const ExternalLink = z
  .object({
    /** Stable id of the service, e.g. `ons-explore`. */
    service: z.string(),
    label: z.string(),
    url: z.url(),
    /** `page` is for people, `data` is for programs. */
    kind: z.enum(["page", "data"]),
    /** The geography vintage the target expects; undefined when it resolves any. */
    vintage: z.instanceof(Temporal.PlainYearMonth).optional(),
    /** How to tell the link works: by HTTP status, or by reading the body (Nomis answers 200 to errors). */
    validate: z.enum(["status", "body"]),
    caveat: z.string().optional(),
    /** The day the behaviour was last checked with real requests. */
    verifiedAt: z.instanceof(Temporal.PlainDate),
  })
  .readonly();
export type ExternalLink = z.infer<typeof ExternalLink>;

/** Day of the research behind the catalogue (issue 33). */
const VERIFIED = Temporal.PlainDate.from("2026-12-05");

const SERVICES = ["ons-explore", "findthatpostcode", "findthatpostcode-json", "wikidata", "wikidata-search", "mapit", "nomis-data"] as const;
export type ServiceId = (typeof SERVICES)[number];

type Draft = Omit<ExternalLink, "verifiedAt" | "service"> & { service: ServiceId };
const link = (draft: Draft): ExternalLink => ({ ...draft, verifiedAt: VERIFIED });

/** Services we looked at and do not offer, and why. Shown by tooling, never as links. */
export const NOT_OFFERED: Readonly<Record<string, string>> = {
  lgbce:
    "LGBCE review pages are keyed by a name slug (/all-reviews/hackney), not a GSS code. The slug rule is verified only for 'Hackney'; names such as 'Bristol, City of' or 'Kingston upon Thames' cannot be derived reliably. Needs a checked lookup table.",
  "nomis-lmp":
    "Labour Market Profile (/reports/lmp/la/{GSS}/report.aspx) does not resolve GSS codes: for E09000012 and for a ward code it returns the same generic 'Area reports' landing page (identical bytes apart from a nonce), so it is not a deep link. Nomis uses its own numeric geography ids there.",
  "ons-census-maps": "The ?lad= and ?ward= parameters of /census/maps/ are not verified to do anything (the page is JavaScript-rendered).",
  openstreetmap: "OSM ref:gss usage is unverified (Overpass answered 406).",
  "democracy-club": "Needs an API key; no ward deep link verified.",
};

const pathCode = (code: string) => encodeURIComponent(code);

const NOMIS_FIELDS = "GEOGRAPHY_CODE,GEOGRAPHY_NAME,OBS_VALUE";

/** Why a Nomis ward link is or is not offered. */
type NomisWard = { readonly offered: true } | { readonly offered: false; readonly reason: string };

function nomisWard(code: WardCode, history: WardHistory | undefined): NomisWard {
  const vintage = formatVintage(NOMIS_WARD_VINTAGE);
  if (history === undefined) {
    return {
      offered: false,
      reason: `No Nomis Census 2021 link: without ward history we cannot tell whether ${code} is in the ${vintage} wards Nomis uses (it answers 200 with an empty body when it is not).`,
    };
  }
  const known = history.existsIn(code, NOMIS_WARD_VINTAGE);
  if (known === true) {
    if (history.inNomis(code) === false) {
      return {
        offered: false,
        reason: `No Nomis Census 2021 link: ${code} is in the ${vintage} wards but Nomis does not serve it as a ward (it uses other codes for the City of London, the Isles of Scilly and one split ward).`,
      };
    }
    return { offered: true };
  }
  if (known === false) {
    return { offered: false, reason: `No Nomis Census 2021 link: ${code} is not in the ${vintage} wards Nomis uses, so there are no Census 2021 figures on this ward.` };
  }
  return { offered: false, reason: `No Nomis Census 2021 link: ward history holds no code list for ${vintage}.` };
}

/** The reasons links were left out for this place and history. Empty when nothing was omitted for a history-dependent reason. */
export function omittedLinks(place: Place, history?: WardHistory): readonly string[] {
  if (place.level !== "ward") return [];
  const nomis = nomisWard(place.code, history);
  return nomis.offered ? [] : [nomis.reason];
}

/**
 * Deep links out to other services for a ward, authority or nation, each with
 * the geography vintage it expects and how to validate it. Pure: no network.
 *
 * `history` is optional. Without it, links whose correctness depends on which
 * vintage a ward code exists in (Nomis ward data) are left out, and the ONS
 * Explore link says so in its caveat.
 */
export function externalLinksFor(place: Place, history?: WardHistory): readonly ExternalLink[] {
  const code = pathCode(place.code);
  const links: ExternalLink[] = [];

  const omitted = omittedLinks(place, history);
  links.push(
    link({
      service: "ons-explore",
      label: "ONS Explore Local Statistics",
      url: `https://www.ons.gov.uk/explore-local-statistics/areas/${code}`,
      kind: "page",
      validate: "status",
      caveat: ["Redirects to a page with the area's name; resolves codes from other vintages and says when a boundary changed.", ...omitted].join(" "),
    }),
    link({
      service: "findthatpostcode",
      label: "findthatpostcode area",
      url: `https://findthatpostcode.uk/areas/${code}.html`,
      kind: "page",
      validate: "status",
      caveat: "Shows its own start and end dates for the code. Contains OS data © Crown copyright; Open Government Licence.",
    }),
    link({
      service: "findthatpostcode-json",
      label: "findthatpostcode area (JSON)",
      url: `https://findthatpostcode.uk/areas/${code}.json`,
      kind: "data",
      validate: "body",
      caveat: "Carries date_start, date_end and active, which say which vintages the code lives in.",
    }),
  );

  if (place.level === "ward" || place.level === "authority") {
    links.push(
      link({
        service: "wikidata",
        label: "Wikidata (GSS code search)",
        url: `https://www.wikidata.org/w/index.php?search=haswbstatement:P836=${code}`,
        kind: "page",
        validate: "status",
        caveat: "Not every area has an item; the search page answers 200 either way.",
      }),
      link({
        service: "wikidata-search",
        label: "Wikidata (GSS code search, JSON)",
        url: `https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=haswbstatement:P836=${code}&format=json`,
        kind: "data",
        validate: "body",
        caveat: "totalhits is 0 when no item carries the code. Property P836 is labelled 2011 but holds current codes too.",
      }),
      link({
        service: "mapit",
        label: "MapIt (mySociety)",
        url: `https://mapit.mysociety.org/area/${code}`,
        kind: "data",
        vintage: MAPIT_VINTAGE,
        validate: "status",
        caveat:
          "Unofficial. Redirects to a numeric id and answers JSON; reports the generations a code exists in. Anonymous quota and terms apply; generation 60 is not proven equal to the ONS wards.",
      }),
    );
  }

  const nomisOk = place.level !== "ward" || nomisWard(place.code, history).offered;
  if (nomisOk) {
    links.push(
      link({
        service: "nomis-data",
        label: "Nomis Census 2021 (total residents, CSV)",
        url: `https://www.nomisweb.co.uk/api/v01/dataset/NM_2021_1.data.csv?geography=${code}&measures=20100&select=${NOMIS_FIELDS}`,
        kind: "data",
        ...(place.level === "ward" ? { vintage: NOMIS_WARD_VINTAGE } : {}),
        validate: "body",
        caveat:
          place.level === "ward"
            ? "Census 2021 on the December 2022 wards. An empty body means the code is not in the table."
            : "An empty body means the code is not in the table; authorities created after 2022 are not checked.",
      }),
    );
  }

  return links;
}

/** What a body check found wrong, or `undefined` when the link works. Pure, for the link checker and tests. */
export function bodyProblem(service: ServiceId, code: string, body: string): string | undefined {
  switch (service) {
    case "nomis-data":
      return body.trim() === "" ? "empty body: code not in Nomis's table" : body.includes(code) ? undefined : "no row for the code";
    case "findthatpostcode-json":
      return body.includes(`"${code}"`) ? undefined : "code not in the JSON";
    case "wikidata-search": {
      const hits = /"totalhits"\s*:\s*(\d+)/.exec(body)?.[1];
      return hits !== undefined && Number(hits) > 0 ? undefined : "no Wikidata item carries the code";
    }
    default:
      return undefined;
  }
}
