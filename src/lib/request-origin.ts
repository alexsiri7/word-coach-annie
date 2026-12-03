/**
 * Whether a browser request came from Annie's own pages, for the proxy's rule that
 * cookie-authenticated writes to the API are same-origin.
 *
 * Fetch metadata decides when present: `Sec-Fetch-Site` must be `same-origin` (or `none`, a
 * request the user started). Without it, `Origin` must be Annie's own: its public origin, or the
 * host the request was sent to. A request with neither header is not from a browser page
 * (scripts, server-to-server clients) and passes; it authenticates like any other.
 */
export const STATE_CHANGING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isOwnOriginRequest(headers: Headers, ownOrigins: readonly string[]): boolean {
    const site = headers.get("sec-fetch-site");
    if (site) return site === "same-origin" || site === "none";

    const origin = headers.get("origin");
    if (!origin) return true;
    if (ownOrigins.includes(origin)) return true;
    const host = headers.get("host");
    try {
        return host !== null && new URL(origin).host === host;
    } catch {
        return false;
    }
}
