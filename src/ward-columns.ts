/**
 * The shape of the ward index text (`wardIndexText` in `wards.ts`) as a zod schema: the type the Worker asserts when it reads
 * the text, and what `ward-columns.test.ts` checks the real built text against. Not imported at runtime (only the type is), so
 * the Worker pays nothing for it.
 */
import { z } from "zod";
import { WardCode } from "./codes.ts";

export const WardColumns = z
  .object({
    vintage: z.string().regex(/^\d{4}-\d{2}$/),
    attribution: z.array(z.string()).readonly(),
    /** `[authority code, authority name]`; `lad` points into it. */
    lads: z.array(z.tuple([z.string(), z.string()]).readonly()).readonly(),
    codes: z.array(WardCode).readonly(),
    names: z.array(z.string()).readonly(),
    /** Welsh names, `""` for none. */
    cy: z.array(z.string()).readonly(),
    /** Position in `lads`. */
    lad: z.array(z.number().int().nonnegative()).readonly(),
    /** Positions in `codes`. */
    neighbours: z.array(z.array(z.number().int().nonnegative()).readonly()).readonly(),
  })
  .superRefine((file, ctx) => {
    const n = file.codes.length;
    for (const key of ["names", "cy", "lad", "neighbours"] as const) {
      if (file[key].length !== n) ctx.addIssue({ code: "custom", message: `${key} has ${file[key].length} entries for ${n} wards` });
    }
    if (file.lad.some((i) => i >= file.lads.length)) ctx.addIssue({ code: "custom", message: "a lad position is out of range" });
    if (file.neighbours.some((list) => list.some((i) => i >= n))) ctx.addIssue({ code: "custom", message: "a neighbour position is out of range" });
  });

export type Columns = z.infer<typeof WardColumns>;
