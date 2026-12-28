/**
 * Client identity for per-IP rate limiting: the IPv4 address, or the /64 prefix
 * of an IPv6 address. One IPv6 client typically controls a whole /64, so keying on
 * the full address would let it take a fresh limit with every request.
 *
 * Railway's edge sets (and overwrites) `X-Real-IP` with the client's remote IP,
 * including behind Cloudflare. `X-Forwarded-For` and `CF-Connecting-IP` are
 * deliberately not read: a client can supply them, and the origin is reachable
 * without Cloudflare (SEC-05). Without the header (local dev, tests) every
 * request shares the "anon" bucket.
 */
export function getClientIp(headers: Headers): string {
    const ip = headers.get("x-real-ip")?.trim();
    if (!ip) return "anon";
    const ipv6 = canonicalIpv6(ip);
    return ipv6 ? (mappedIpv4(ipv6) ?? ipv6Prefix64(ipv6)) : ip;
}

/** The lowercase, zero-compressed, all-hex form, or null when `ip` is not IPv6. */
function canonicalIpv6(ip: string): string | null {
    const url = `http://[${ip}]`;
    return URL.canParse(url) ? new URL(url).hostname.slice(1, -1) : null;
}

/** IPv4-mapped addresses (::ffff:a.b.c.d) all share one /64 but are distinct IPv4 clients. */
function mappedIpv4(ipv6: string): string | null {
    const match = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(ipv6);
    if (!match) return null;
    return match
        .slice(1)
        .map((group) => parseInt(group, 16))
        .flatMap((group) => [group >> 8, group & 0xff])
        .join(".");
}

function ipv6Prefix64(ipv6: string): string {
    const [head, tail] = ipv6.split("::").map((part) => (part ? part.split(":") : []));
    const groups = tail
        ? [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail]
        : head;
    return `${groups.slice(0, 4).join(":")}::/64`;
}
