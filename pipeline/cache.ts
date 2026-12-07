import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";
import { InstantCodec } from "../src/temporal.ts";

/**
 * Whether a step may touch the network. Offline by default, so running any
 * step by mistake can never re-download the world. See GLOSSARY.md "Fetch policy".
 */
export type FetchPolicy = Readonly<{
  /** Fetch files that are missing. Never touches files that exist. */
  fetch: boolean;
  /** Replace files that already exist. Implies `fetch`. */
  refetch: boolean;
}>;

export const OFFLINE: FetchPolicy = { fetch: false, refetch: false };

export function fetchPolicy(flags: Readonly<{ fetch?: boolean; refetch?: boolean }>): FetchPolicy {
  const refetch = flags.refetch ?? false;
  return { fetch: (flags.fetch ?? false) || refetch, refetch };
}

/** Sidecar `<file>.meta.json`: where a cached file came from. Parsed, not just validated: `fetchedAt` is a `Temporal.Instant`. */
export const Meta = z
  .object({
    /** URL the bytes were fetched from. */
    source: z.string(),
    /** ONS service or release name. */
    service: z.string(),
    /** Vintage of the release. `month` is 0 when ONS gives only a year. */
    year: z.number().int(),
    month: z.number().int().min(0).max(12),
    fetchedAt: InstantCodec,
    bytes: z.number().int().nonnegative(),
    /** Number of records, where the format has them. */
    records: z.number().int().nonnegative().optional(),
  })
  .readonly();
export type Meta = z.infer<typeof Meta>;

export type Provenance = Omit<Meta, "fetchedAt" | "bytes">;

export type Cached = Readonly<{ path: string; meta: Meta; fetched: boolean }>;

export class MissingCacheError extends Error {
  constructor(path: string) {
    super(`${path} is not cached. Run again with --fetch to download it.`);
    this.name = "MissingCacheError";
  }
}

const metaPath = (path: string) => `${path}.meta.json`;

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

export async function readMeta(path: string): Promise<Meta> {
  return Meta.parse(JSON.parse(await readFile(metaPath(path), "utf8")));
}

/**
 * Return a cached file, producing it only if the policy allows.
 *
 * - cached, no `refetch`: use it. `produce` is never called.
 * - missing, no `fetch`: throw {@link MissingCacheError}.
 * - otherwise: `produce` writes to a `.partial` file, which replaces the real
 *   one only after it succeeds, so a failed fetch never damages an existing file.
 */
export async function cached(
  path: string,
  policy: FetchPolicy,
  produce: (partial: string) => Promise<Provenance>,
): Promise<Cached> {
  const present = await exists(path);
  const described = await exists(metaPath(path));

  if (present && !described) {
    throw new Error(`${path} has no ${metaPath(path)}; refusing to guess where it came from.`);
  }
  if (present && !policy.refetch) {
    return { path, meta: await readMeta(path), fetched: false };
  }
  if (!policy.fetch) throw new MissingCacheError(path);

  await mkdir(dirname(path), { recursive: true });
  const partial = `${path}.partial`;
  try {
    const provenance = await produce(partial);
    const { size } = await stat(partial);
    const meta: Meta = { ...provenance, fetchedAt: Temporal.Now.instant(), bytes: size };
    // Meta first: a crash between the two leaves meta without data (refetched), never data without meta (an error).
    await writeFile(metaPath(path), `${JSON.stringify(Meta.encode(meta), null, 2)}\n`);
    await rename(partial, path);
    return { path, meta, fetched: true };
  } finally {
    await rm(partial, { force: true });
  }
}
