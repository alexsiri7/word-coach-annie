/**
 * Sign-out must end a login everywhere, including copies of the session cookie renewed elsewhere.
 * Real signed tokens and a real blocklist table, through the proxy and the route handlers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { testPrisma } from "./setup";
import { prisma } from "@/lib/db";
import { proxy } from "@/proxy";
import { POST as refresh } from "@/app/api/auth/refresh/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { GET as me } from "@/app/api/auth/me/route";
import { createSessionToken, verifySessionToken, REFRESH_MAX_AGE } from "@/lib/auth";
import { createRefreshToken } from "@/lib/auth-server";

const EMAIL = "revocation@test.com";

function request(path: string, method: string, cookies: { session?: string; refresh?: string }): NextRequest {
    const req = new NextRequest(`http://localhost:3000${path}`, { method });
    if (cookies.session) req.cookies.set("annie_session", cookies.session);
    if (cookies.refresh) req.cookies.set("annie_refresh", cookies.refresh);
    return req;
}

/** The session JWT set by a response. */
function sessionFrom(res: Response): string {
    return /annie_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1];
}

const proxyStatus = async (session: string) => (await proxy(request("/api/projects", "GET", { session }))).status;
const refreshWith = (cookies: { session?: string; refresh?: string }) =>
    refresh(request("/api/auth/refresh", "POST", cookies));

describe("session revocation", () => {
    let claims: { userId: string; email: string; name: string; familyId: string };

    beforeEach(async () => {
        vi.stubEnv("JWT_SECRET", "session-revocation-secret-0123456789abcdef");
        vi.stubEnv("GOOGLE_CLIENT_ID", "test-client-id");
        vi.stubEnv("GOOGLE_CLIENT_SECRET", "test-client-secret");
        vi.stubEnv("ALLOWED_EMAILS", EMAIL);
        const user = await testPrisma.user.create({ data: { email: EMAIL, name: "R", googleId: crypto.randomUUID() } });
        claims = { userId: user.id, email: user.email, name: user.name, familyId: crypto.randomUUID() };
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("rejects a copy of the session renewed elsewhere once the owner signs out", async () => {
        const mine = await createSessionToken(claims);
        const stolen = sessionFrom(await refreshWith({ session: mine }));
        expect(await proxyStatus(stolen)).toBe(200);

        await logout(request("/api/auth/logout", "POST", { session: mine }));

        expect((await refreshWith({ session: stolen })).status).toBe(401);
        expect(await proxyStatus(stolen)).toBe(401);
        expect(await proxyStatus(mine)).toBe(401);
        expect((await me(request("/api/auth/me", "GET", { session: stolen }))).status).toBe(401);
    });

    it("ends the login from a refresh cookie that someone else already rotated", async () => {
        const mine = await createRefreshToken(claims);
        const stolen = sessionFrom(await refreshWith({ refresh: mine }));

        await logout(request("/api/auth/logout", "POST", { refresh: mine }));

        expect(await proxyStatus(stolen)).toBe(401);
    });

    it("rejects a session whose own jti is blocklisted", async () => {
        const session = await createSessionToken(claims);
        const { jti } = (await verifySessionToken(session))!;
        await testPrisma.revokedToken.create({
            data: { jti: jti!, userId: claims.userId, expiresAt: new Date(Date.now() + 60_000) },
        });
        expect(await proxyStatus(session)).toBe(401);
    });

    it("fails closed in the proxy when the blocklist cannot be read", async () => {
        const session = await createSessionToken(claims);
        vi.spyOn(prisma.revokedToken, "findUnique").mockRejectedValue(new Error("DB down"));
        expect(await proxyStatus(session)).toBe(401);
    });

    it("stops renewing from the session cookie alone past the cap, but not with the refresh token", async () => {
        const authTime = Math.floor(Date.now() / 1000) - REFRESH_MAX_AGE - 60;
        const session = await createSessionToken({ ...claims, authTime });
        expect((await refreshWith({ session })).status).toBe(401);

        const res = await refreshWith({ session, refresh: await createRefreshToken(claims) });
        expect(res.status).toBe(200);
        expect((await verifySessionToken(sessionFrom(res)))!.authTime).toBeGreaterThan(authTime + REFRESH_MAX_AGE);
    });

    it("carries authTime unchanged when renewing from the session cookie", async () => {
        const authTime = Math.floor(Date.now() / 1000) - 1000;
        const res = await refreshWith({ session: await createSessionToken({ ...claims, authTime }) });
        expect((await verifySessionToken(sessionFrom(res)))!.authTime).toBe(authTime);
    });
});
