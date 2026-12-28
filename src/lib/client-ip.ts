import { isIPv4, isIPv6, SocketAddress } from "node:net";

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
    if (!isIPv6(ip)) return ip;
    const { address } = new SocketAddress({ address: ip, family: "ipv6" });
    // IPv4-mapped addresses (::ffff:a.b.c.d) all share one /64 but are distinct IPv4 clients.
    const mapped = address.replace(/^::ffff:/, "");
    return isIPv4(mapped) ? mapped : ipv6Prefix64(address);
}

function ipv6Prefix64(ipv6: string): string {
    const [head, tail] = ipv6.split("::").map((part) => (part ? part.split(":") : []));
    const groups = tail
        ? [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail]
        : head;
    return `${groups.slice(0, 4).join(":")}::/64`;
}
