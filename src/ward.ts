import { z } from "zod";
import { LadCode, WardCode } from "./codes.ts";

const Shape = z.object({
  code: WardCode,
  name: z.string().min(1),
  /** Welsh name, when ONS gives one. */
  nameCy: z
    .string()
    .nullish()
    .transform((name) => name?.trim() || undefined),
  lad: LadCode,
  ladName: z.string().min(1),
});

/** What we keep about each ward. Parsed once at the pipeline boundary. */
export const WardProperties = Shape.readonly();
export type WardProperties = z.infer<typeof WardProperties>;

/** A ward as stored in the built topology: its properties plus its neighbours. */
export const Ward = Shape.extend({ neighbours: z.array(WardCode).readonly() }).readonly();
export type Ward = z.infer<typeof Ward>;
