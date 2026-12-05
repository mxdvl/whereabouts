import { z } from "zod";
import { LadCode, WardCode } from "./codes.ts";

/** What we keep about each ward. Parsed once at the pipeline boundary. */
export const WardProperties = z
  .object({
    code: WardCode,
    name: z.string().min(1),
    /** Welsh name, when ONS gives one. */
    nameCy: z.string().nullish().transform((name) => name?.trim() || undefined),
    lad: LadCode,
    ladName: z.string().min(1),
  })
  .readonly();
export type WardProperties = z.infer<typeof WardProperties>;
