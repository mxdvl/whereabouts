import { z } from "zod";
import { WardCode } from "./codes.ts";

/** A full postcode in canonical form: upper case, one space, e.g. `E9 5QT`. */
export const Postcode = z
  .string()
  .regex(/^[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}$/)
  .brand<"Postcode">();
export type Postcode = z.infer<typeof Postcode>;

/** Parse whatever a person typed (`e95qt`, ` E9  5QT `) into a {@link Postcode}. */
export function parsePostcode(input: string): Postcode | undefined {
  const compact = input.toUpperCase().replace(/\s+/g, "");
  if (compact.length < 5 || compact.length > 7) return undefined;
  const parsed = Postcode.safeParse(`${compact.slice(0, -3)} ${compact.slice(-3)}`);
  return parsed.success ? parsed.data : undefined;
}

/** GLOSSARY.md: unit `E9 5QT`, sector `E9 5`, district `E9`, area `E`. */
export const postcodeParts = (postcode: Postcode) => ({
  sector: postcode.slice(0, -2),
  district: postcode.slice(0, postcode.indexOf(" ")),
  area: /^[A-Z]+/.exec(postcode)![0],
});

/** One postcode: its ward and where it is, to 5 decimal places (about 1 m). */
export const PostcodeRecord = z
  .tuple([Postcode, WardCode, z.coerce.number(), z.coerce.number()])
  .transform(([postcode, ward, latitude, longitude]) => ({ postcode, ward, latitude, longitude }))
  .readonly();
export type PostcodeRecord = z.infer<typeof PostcodeRecord>;

/** Parents the postcode lookup gives for local authority districts (see GLOSSARY.md, Nation and Region). */
export type Hierarchy = Readonly<{
  nations: ReadonlyMap<string, string>;
  regions: ReadonlyMap<string, string>;
  /** District code -> its region, or its nation for Wales (which has no regions). */
  authorities: ReadonlyMap<string, string>;
}>;

export type PostcodeLookup = Readonly<{
  vintage: Temporal.PlainYearMonth;
  attribution: readonly string[];
  /** `undefined` if the postcode is not a live England or Wales postcode. */
  find: (postcode: Postcode) => PostcodeRecord | undefined;
  /** Every postcode area (`E`, `EC`, `SW`...) in England and Wales, sorted. */
  areas: readonly string[];
  /** Every live postcode in an area, sorted; empty if there is no such area. */
  inArea: (area: string) => readonly PostcodeRecord[];
  /** The areas a ward's postcodes fall in, with how many postcodes in each. */
  wardAreas: (ward: WardCode) => ReadonlyMap<string, number>;
  hierarchy: Hierarchy;
}>;
