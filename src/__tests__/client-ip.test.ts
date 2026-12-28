import { describe, it, expect } from "vitest";
import { getClientIp } from "@/lib/client-ip";

describe("getClientIp", () => {
    it("returns the trimmed x-real-ip", () => {
        expect(getClientIp(new Headers({ "x-real-ip": " 1.2.3.4 " }))).toBe("1.2.3.4");
    });

    it("ignores x-forwarded-for and cf-connecting-ip when x-real-ip is present", () => {
        const headers = new Headers({
            "x-real-ip": "1.2.3.4",
            "x-forwarded-for": "6.6.6.6, 1.2.3.4",
            "cf-connecting-ip": "7.7.7.7",
        });
        expect(getClientIp(headers)).toBe("1.2.3.4");
    });

    it("returns anon when only client-controlled headers are present", () => {
        const headers = new Headers({
            "x-forwarded-for": "6.6.6.6",
            "cf-connecting-ip": "7.7.7.7",
        });
        expect(getClientIp(headers)).toBe("anon");
    });

    it("returns anon when x-real-ip is empty or whitespace", () => {
        expect(getClientIp(new Headers({ "x-real-ip": "" }))).toBe("anon");
        expect(getClientIp(new Headers({ "x-real-ip": "   " }))).toBe("anon");
    });

    const keyOf = (ip: string) => getClientIp(new Headers({ "x-real-ip": ip }));

    it.each([
        ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
        ["2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
        ["2001:0DB8:0001:0002:0:0:0:1", "2001:db8:1:2::/64"],
        ["2001:db8:1:2:3:4:192.0.2.1", "2001:db8:1:2::/64"],
        ["2001:db8::1", "2001:db8:0:0::/64"],
        ["2001:db8:0:0:1::", "2001:db8:0:0::/64"],
        ["2001:db8:0:1::1", "2001:db8:0:1::/64"],
        ["::1", "0:0:0:0::/64"],
    ])("keys IPv6 %s by its /64 prefix", (ip, key) => {
        expect(keyOf(ip)).toBe(key);
    });

    it("keeps IPv6 clients in neighbouring /64s apart", () => {
        expect(keyOf("2001:db8:1:2::1")).not.toBe(keyOf("2001:db8:1:3::1"));
    });

    it.each(["::ffff:203.0.113.7", "::FFFF:cb00:7107", "0:0:0:0:0:ffff:203.0.113.7"])(
        "keys IPv4-mapped %s by its IPv4 address",
        (ip) => {
            expect(keyOf(ip)).toBe("203.0.113.7");
        },
    );

    it("returns a value that is not an IP address unchanged", () => {
        expect(keyOf("unknown")).toBe("unknown");
        expect(keyOf("fe80::1%eth0")).toBe("fe80::1%eth0");
    });
});
