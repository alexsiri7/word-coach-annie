/**
 * Whether a browser sent a request from Annie's own pages, for the proxy's check on
 * cookie-authenticated writes to the API.
 *
 * The session cookie is SameSite=Lax, so other sites' requests carry no cookie, but pages on
 * sibling subdomains of the same site do. Fetch metadata (`Sec-Fetch-Site`) tells them apart:
 * only `same-origin` (and `none`, a request the user started) pass. A browser that sends no fetch
 * metadata is judged by `Origin`, which must be Annie's own: its public origin, or the host the
 * request was sent to. A request with neither header did not come from a browser page (scripts,
 * server-to-server clients) and passes; it has to authenticate like any other.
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
