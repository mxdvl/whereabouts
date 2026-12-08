import { z } from "zod";

/**
 * GSS codes, parsed once into branded types so a ward code can never be
 * passed where a local authority code is expected. See GLOSSARY.md "GSS code".
 */
export const WardCode = z
  .string()
  .regex(/^[EW]05\d{6}$/)
  .brand<"WardCode">();
export type WardCode = z.infer<typeof WardCode>;

/** `E06` unitary, `E07` district, `E08` metropolitan district, `E09` London borough, `W06` Welsh unitary. */
export const LadCode = z
  .string()
  .regex(/^(E0[6-9]|W06)\d{6}$/)
  .brand<"LadCode">();
export type LadCode = z.infer<typeof LadCode>;
