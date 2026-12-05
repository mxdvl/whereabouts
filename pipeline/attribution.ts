/** The statements ONS requires. Which apply where is in NOTICE.md. */

const ONS = "Source: Office for National Statistics licensed under the Open Government Licence v.3.0";
const os = (year: number) => `Contains OS data © Crown copyright and database right ${year}`;
const royalMail = (year: number) => `Contains Royal Mail data © Royal Mail copyright and database right ${year}`;

/** For boundaries (wards, local authority districts, Output Areas). */
export const boundaryAttribution = (year: number): readonly string[] => [ONS, os(year)];

/** For anything derived from the postcode lookup (NSPL). */
export const postcodeAttribution = (year: number): readonly string[] => [ONS, os(year), royalMail(year)];
