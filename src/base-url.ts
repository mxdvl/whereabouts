/**
 * How the base URL of every link is decided, in one place. A page URL is `<base><path>`.
 *  1. The Worker uses the origin of the request, so production, previews and `mise run dev` each link to themselves.
 *  2. The stdio server has no request: it uses `WHEREABOUTS_BASE_URL`, which `mise run dev` and `mise run start`
 *     set to the local server, else production.
 * No `node:*` imports.
 */

export const PRODUCTION_URL = "https://whereabouts.mxdvl.com";

/** The base URL for links: the request's origin if there is one, else `WHEREABOUTS_BASE_URL`, else production. No trailing slash. */
export function baseUrl({ origin, env }: Readonly<{ origin?: string; env?: Readonly<Record<string, string | undefined>> }> = {}): string {
  const chosen = origin ?? env?.["WHEREABOUTS_BASE_URL"] ?? PRODUCTION_URL;
  let url: URL;
  try {
    url = new URL(chosen);
  } catch {
    throw new Error(`The base URL is not a URL: ${chosen}`);
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}
