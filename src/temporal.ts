import { z } from "zod";

/** ISO 8601 instant on disk, `Temporal.Instant` in memory. Needs Node 26+. */
export const InstantCodec = z.codec(
  z.iso.datetime(),
  z.instanceof(Temporal.Instant),
  { decode: (iso) => Temporal.Instant.from(iso), encode: (instant) => instant.toString() },
);

/** `"2026-12"` on disk, `Temporal.PlainYearMonth` in memory. */
export const YearMonthCodec = z.codec(
  z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  z.instanceof(Temporal.PlainYearMonth),
  { decode: (text) => Temporal.PlainYearMonth.from(text), encode: (value) => value.toString() },
);
