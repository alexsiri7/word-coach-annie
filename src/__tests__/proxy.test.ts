import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { proxy } from "@/proxy";
import { resetRateLimitStore, resetRedisClient } from "@/lib/rate-limit";

const mockRedisEval = vi.fn();
vi.mock("ioredis", () => ({
    default: vi.fn().mockImplementation(function () {
        return { eval: mockRedisEval, on: vi.fn() };
    }),
}));

// Mock Sentry
vi.mock("@sentry/nextjs", () => ({
    setUser: vi.fn(),
    captureException: vi.fn(),
}));

import * as Sentry from "@sentry/nextjs";

// Mock oauth-tokens module
vi.mock("@/lib/oauth-tokens", () => ({
    verifyMcpToken: vi.fn(async () => null),
}));

import { verifyMcpToken } from "@/lib/oauth-tokens";

// The grant lookup is a DB read: mocked, standing unless a test says otherwise.
vi.mock("@/lib/mcp-grants", () => ({
    isMcpGrantActive: vi.fn(async () => true),
}));

import { isMcpGrantActive } from "@/lib/mcp-grants";

// Only the DB lookup is mocked; the prefix and the path/scope rules stay real.
vi.mock("@/lib/personal-tokens", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/personal-tokens")>()),
    verifyPersonalToken: vi.fn(async () => null),
}));

import { verifyPersonalToken } from "@/lib/personal-tokens";

// Mock auth module; the legacy API_TOKEN cookie helpers stay real so their verification is exercised end to end.
vi.mock("@/lib/auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/auth")>();
    return {
        SESSION_COOKIE_NAME: "annie_session",
        SESSION_MAX_AGE: actual.SESSION_MAX_AGE,
        createLegacySessionCookie: actual.createLegacySessionCookie,
        verifyLegacySessionCookie: actual.verifyLegacySessionCookie,
        verifySessionToken: vi.fn(async () => null),
        isAuthEnabled: vi.fn(() => false),
        isGoogleAuthMode: vi.fn(() => false),
        safeEqual: (a: string, b: string) => a === b,
    };
});

import { isAuthEnabled, isGoogleAuthMode, createLegacySessionCookie, verifySessionToken, SESSION_MAX_AGE } from "@/lib/auth";

function createRequest(path: string, options?: {
    method?: string;
    headers?: Record<string, string>;
    cookies?: Record<string, string>;
}): NextRequest {
    const url = `http://localhost:3000${path}`;
    const req = new NextRequest(url, {
        method: options?.method ?? "GET",
        headers: options?.headers,
    });
    if (options?.cookies) {
        for (const [name, value] of Object.entries(options.cookies)) {
            req.cookies.set(name, value);
        }
    }
    return req;
}

describe("proxy", () => {
    let origApiToken: string | undefined;

    beforeEach(() => {
        origApiToken = process.env.API_TOKEN;
        vi.clearAllMocks();
        vi.mocked(isGoogleAuthMode).mockReturnValue(false);
        resetRateLimitStore();
    });

    afterEach(() => {
        if (origApiToken !== undefined) process.env.API_TOKEN = origApiToken;
        else delete process.env.API_TOKEN;
        vi.unstubAllEnvs();
    });

    it("passes through when auth is not enabled", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(false);
        const req = createRequest("/api/projects");
        const res = await proxy(req);
        expect(res.status).toBe(200); // NextResponse.next() returns 200
        const csp = res.headers.get("Content-Security-Policy");
        expect(csp).toBeTruthy();
        expect(csp).toContain("script-src");
        // Core security guarantee: no unsafe-inline in script-src
        expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    });

    it("allows public paths when auth is enabled", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/api/health");
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    it("allows the calendar feed without a session (token in the URL is the credential)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/api/calendar/opportunities/some-token.ics");
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    describe("/api/metrics", () => {
        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            process.env.API_TOKEN = "my-token";
        });

        afterEach(() => {
            vi.mocked(verifySessionToken).mockResolvedValue(null);
            vi.mocked(verifyMcpToken).mockResolvedValue(null);
        });

        it("rejects an unauthenticated request", async () => {
            const res = await proxy(createRequest("/api/metrics"));
            expect(res.status).toBe(401);
        });

        it("allows the API_TOKEN bearer", async () => {
            const res = await proxy(createRequest("/api/metrics", {
                headers: { authorization: "Bearer my-token" },
            }));
            expect(res.status).toBe(200);
        });

        it("rejects a user session cookie", async () => {
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "user-123",
                email: "test@example.com",
                name: "Test",
            });
            const res = await proxy(createRequest("/api/metrics", {
                cookies: { annie_session: "valid-jwt-token" },
            }));
            expect(res.status).toBe(401);
        });

        it("rejects a valid API_TOKEN login cookie", async () => {
            const res = await proxy(createRequest("/api/metrics", {
                cookies: { annie_session: await createLegacySessionCookie("my-token") },
            }));
            expect(res.status).toBe(401);
        });

        it("rejects an MCP access token", async () => {
            vi.mocked(verifyMcpToken).mockResolvedValue({
                userId: "mcp-user",
                email: "mcp@example.com",
                clientId: "test-client",
                familyId: "fam-1",
                jti: "mcp-jti-1",
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            const res = await proxy(createRequest("/api/metrics", {
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(401);
        });
    });

    it("allows /api/auth/login path", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/api/auth/login");
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    it("allows /api/auth/refresh without a session cookie (endpoint handles auth itself)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/api/auth/refresh");
        const res = await proxy(req);
        // Public path — proxy passes through; the route handler returns 401 for
        // missing/revoked cookies (tested in auth-refresh-route.test.ts).
        expect(res.status).toBe(200);
    });

    it("allows /login path", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/login");
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    it("allows valid Bearer token on API routes", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        process.env.API_TOKEN = "valid-token";
        const req = createRequest("/api/projects", {
            headers: { authorization: "Bearer valid-token" },
        });
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    it("rejects invalid Bearer token on API routes", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        process.env.API_TOKEN = "valid-token";
        const req = createRequest("/api/projects", {
            headers: { authorization: "Bearer wrong-token" },
        });
        const res = await proxy(req);
        expect(res.status).toBe(401);
    });

    it("allows valid JWT session cookie", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        vi.mocked(verifySessionToken).mockResolvedValue({
            userId: "user-123",
            email: "test@example.com",
            name: "Test",
        });
        const req = createRequest("/api/projects", {
            cookies: { annie_session: "valid-jwt-token" },
        });
        const res = await proxy(req);
        expect(res.status).toBe(200);
        expect(res.headers.get("x-middleware-request-x-user-id")).toBe("user-123");
    });

    describe("legacy API_TOKEN session cookie", () => {
        const legacyRequest = (cookie: string) =>
            createRequest("/api/projects", { cookies: { annie_session: cookie } });

        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue(null);
            process.env.API_TOKEN = "my-token";
        });

        it("accepts a freshly issued cookie", async () => {
            const res = await proxy(legacyRequest(await createLegacySessionCookie("my-token")));
            expect(res.status).toBe(200);
        });

        it("rejects a cookie older than SESSION_MAX_AGE", async () => {
            const issued = Date.now() - (SESSION_MAX_AGE + 60) * 1000;
            const res = await proxy(legacyRequest(await createLegacySessionCookie("my-token", issued)));
            expect(res.status).toBe(401);
        });

        it("rejects a tampered cookie", async () => {
            const cookie = await createLegacySessionCookie("my-token");
            const tampered = cookie.slice(0, -1) + (cookie.endsWith("0") ? "1" : "0");
            const res = await proxy(legacyRequest(tampered));
            expect(res.status).toBe(401);
        });

        it("rejects a cookie issued before API_TOKEN was rotated", async () => {
            const res = await proxy(legacyRequest(await createLegacySessionCookie("previous-token")));
            expect(res.status).toBe(401);
        });

        it("rejects the old deterministic session value", async () => {
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("annie-session:my-token"));
            const legacy = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
            const res = await proxy(legacyRequest(legacy));
            expect(res.status).toBe(401);
        });
    });

    describe("Google-auth mode (SEC-005)", () => {
        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(isGoogleAuthMode).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue(null);
            process.env.API_TOKEN = "my-token";
        });

        it("rejects the API_TOKEN bearer on API routes", async () => {
            const res = await proxy(createRequest("/api/projects", {
                headers: { authorization: "Bearer my-token" },
            }));
            expect(res.status).toBe(401);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("redirects a page request carrying only the API_TOKEN bearer to login", async () => {
            const res = await proxy(createRequest("/project/abc", {
                headers: { authorization: "Bearer my-token" },
            }));
            expect(res.status).toBe(307);
            expect(res.headers.get("location")).toContain("/login");
        });

        it("still allows the API_TOKEN bearer on /api/metrics", async () => {
            const res = await proxy(createRequest("/api/metrics", {
                headers: { authorization: "Bearer my-token" },
            }));
            expect(res.status).toBe(200);
        });

        it("rejects a valid API_TOKEN login cookie", async () => {
            const res = await proxy(createRequest("/api/projects", {
                cookies: { annie_session: await createLegacySessionCookie("my-token") },
            }));
            expect(res.status).toBe(401);
        });

        it("still allows a JWT session cookie with its user", async () => {
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "user-123",
                email: "test@example.com",
                name: "Test",
            });
            const res = await proxy(createRequest("/api/projects", {
                cookies: { annie_session: "valid-jwt-token" },
            }));
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("user-123");
        });
    });

    it("returns 401 for unauthenticated API requests", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/api/projects");
        const res = await proxy(req);
        expect(res.status).toBe(401);
    });

    it("redirects unauthenticated page requests to login", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/dashboard");
        const res = await proxy(req);
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toContain("/login");
        expect(res.headers.get("location")).toContain("from=%2Fdashboard");
    });

    it("serves the offline page logged out, so the service worker can precache it (#1735)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const res = await proxy(createRequest("/offline"));
        expect(res.status).toBe(200);
    });

    it("never rate-limits the offline page, which the service worker precaches on install (#1735)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const headers = { "x-real-ip": "5.5.5.5" };
        for (let i = 0; i < 80; i++) {
            expect((await proxy(createRequest("/offline", { headers }))).status).toBe(200);
        }
    });

    it("leaves the scripts the service worker imports out of the proxy (#1735)", async () => {
        const { config } = await import("@/proxy");
        const matcher = new RegExp(`^${config.matcher[0]}$`);
        for (const file of ["/sw.js", "/workbox-ba70dd89.js", "/fallback-ce627215c0e4a9af.js", "/worker-d8c81df2625cca36.js", "/swe-worker-5c72df51bb1f6ee0.js"]) {
            expect(matcher.test(file), file).toBe(false);
        }
        for (const file of ["/icon-192.png", "/apple-touch-icon.png", "/favicon.svg", "/og-image.png"]) {
            expect(matcher.test(file), file).toBe(false);
        }
        expect(matcher.test("/project/abc/cover.png")).toBe(true);
        expect(matcher.test("/offline")).toBe(true);
        expect(matcher.test("/project/abc")).toBe(true);
    });

    it("redirects unauthenticated / to /landing", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/");
        const res = await proxy(req);
        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toContain("/landing");
    });

    it("does not include 'from' param in root redirect", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/");
        const res = await proxy(req);
        const location = res.headers.get("location") ?? "";
        expect(location).not.toContain("from=");
    });

    it.each(["/privacy", "/terms", "/dmca"])("serves %s to anonymous visitors", async (path) => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const res = await proxy(createRequest(path));
        expect(res.status).toBe(200);
    });

    it("allows /landing path without auth", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        const req = createRequest("/landing");
        const res = await proxy(req);
        expect(res.status).toBe(200);
    });

    it("sets Sentry user with id only on JWT session path (no email)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        vi.mocked(verifySessionToken).mockResolvedValue({
            userId: "sentry-user",
            email: "sentry@example.com",
            name: "Test",
        });
        const req = createRequest("/api/projects", {
            cookies: { annie_session: "valid-jwt-token" },
        });
        await proxy(req);
        expect(Sentry.setUser).toHaveBeenCalledWith({ id: "sentry-user" });
        expect(Sentry.setUser).not.toHaveBeenCalledWith(
            expect.objectContaining({ email: expect.any(String) })
        );
    });

    it("sets Sentry user with id only on MCP token path (no email)", async () => {
        vi.mocked(isAuthEnabled).mockReturnValue(true);
        vi.mocked(verifyMcpToken).mockResolvedValue({
            userId: "mcp-user",
            email: "mcp@example.com",
            clientId: "test-client",
            familyId: "fam-1",
            jti: "mcp-jti-1",
            exp: Math.floor(Date.now() / 1000) + 3600,
        });
        const req = createRequest("/api/mcp", {
            headers: { authorization: "Bearer mcp-token" },
        });
        await proxy(req);
        expect(Sentry.setUser).toHaveBeenCalledWith({ id: "mcp-user" });
        expect(Sentry.setUser).not.toHaveBeenCalledWith(
            expect.objectContaining({ email: expect.any(String) })
        );
    });

    describe("MCP access tokens (SEC-002)", () => {
        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifyMcpToken).mockResolvedValue({
                userId: "mcp-user",
                email: "mcp@example.com",
                clientId: "test-client",
                familyId: "fam-1",
                jti: "mcp-jti-3",
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
        });

        it("reaches the MCP endpoint as its user", async () => {
            const res = await proxy(createRequest("/api/mcp", {
                method: "POST",
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("mcp-user");
            expect(isMcpGrantActive).toHaveBeenCalledWith("fam-1", "mcp-user");
        });

        it("refuses a token whose grant was revoked with 401 (#1573)", async () => {
            vi.mocked(isMcpGrantActive).mockResolvedValueOnce(false);
            const res = await proxy(createRequest("/api/mcp", {
                method: "POST",
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(401);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("refuses a token with no family, so its client refreshes into one (#1573)", async () => {
            vi.mocked(verifyMcpToken).mockResolvedValueOnce({
                userId: "mcp-user",
                email: "mcp@example.com",
                clientId: "test-client",
                jti: "mcp-jti-4",
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            const res = await proxy(createRequest("/api/mcp", {
                method: "POST",
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(401);
            expect(isMcpGrantActive).not.toHaveBeenCalled();
        });

        it.each([
            ["GET", "/api/projects"],
            ["POST", "/api/account/api-tokens"],
            ["GET", "/api/auth/export-data"],
            ["DELETE", "/api/auth/delete-account"],
            ["GET", "/api/mcp-other"],
            ["GET", "/projects"],
        ])("refuses %s %s with 403", async (method, path) => {
            const res = await proxy(createRequest(path, {
                method,
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(403);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("does not spend rate-limit quota on refused requests", async () => {
            for (let i = 0; i < 70; i++) {
                const refused = await proxy(createRequest("/api/account/api-tokens", {
                    method: "POST",
                    headers: { authorization: "Bearer mcp-token" },
                }));
                expect(refused.status).toBe(403);
            }
            const res = await proxy(createRequest("/api/mcp", {
                method: "POST",
                headers: { authorization: "Bearer mcp-token" },
            }));
            expect(res.status).toBe(200);
        });
    });

    describe("identity header stripping (SEC-03)", () => {
        it("drops client-supplied x-user-id on the API_TOKEN bearer branch", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            process.env.API_TOKEN = "valid-token";
            const req = createRequest("/api/projects", {
                headers: {
                    authorization: "Bearer valid-token",
                    "x-user-id": "victim-id",
                    "x-user-email": "victim@example.com",
                },
            });
            const res = await proxy(req);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
            expect(res.headers.get("x-middleware-request-x-user-email")).toBeNull();
        });

        it("drops client-supplied x-user-id on public paths", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const req = createRequest("/oauth/register", { headers: { "x-user-id": "victim-id" } });
            const res = await proxy(req);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("drops client-supplied x-user-id when auth is disabled", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const req = createRequest("/api/projects", { headers: { "x-user-id": "victim-id" } });
            const res = await proxy(req);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("drops client-supplied x-user-id on the legacy API_TOKEN cookie branch", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue(null);
            process.env.API_TOKEN = "my-token";
            const req = createRequest("/api/projects", {
                headers: { "x-user-id": "victim-id" },
                cookies: { annie_session: await createLegacySessionCookie("my-token") },
            });
            const res = await proxy(req);
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("overrides client-supplied x-user-id with the verified JWT identity", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "user-123",
                email: "test@example.com",
                name: "Test",
            });
            const req = createRequest("/api/projects", {
                headers: { "x-user-id": "victim-id", "x-user-email": "victim@example.com" },
                cookies: { annie_session: "valid-jwt-token" },
            });
            const res = await proxy(req);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("user-123");
            expect(res.headers.get("x-middleware-request-x-user-email")).toBe("test@example.com");
        });

        it("overrides client-supplied x-user-id with the verified MCP identity", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifyMcpToken).mockResolvedValue({
                userId: "mcp-user",
                email: "mcp@example.com",
                clientId: "test-client",
                familyId: "fam-1",
                jti: "mcp-jti-2",
                exp: Math.floor(Date.now() / 1000) + 3600,
            });
            const req = createRequest("/api/mcp", {
                headers: { authorization: "Bearer mcp-token", "x-user-id": "victim-id" },
            });
            const res = await proxy(req);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("mcp-user");
        });
    });

    describe("personal API tokens", () => {
        const writeToken = {
            tokenId: "tok-write",
            userId: "pat-user",
            email: "pat@example.com",
            scope: "write" as const,
            projectId: null,
        };

        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            process.env.API_TOKEN = "my-token";
        });

        afterEach(() => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(null);
        });

        function patRequest(path: string, method = "GET", headers: Record<string, string> = {}) {
            return createRequest(path, {
                method,
                headers: { authorization: "Bearer annie_pat_secret", ...headers },
            });
        }

        it("forwards the token's identity and scope on a scene write", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            const res = await proxy(patRequest("/api/nodes/n1/content", "PUT", { "x-user-id": "victim-id" }));
            expect(res.status).toBe(200);
            expect(verifyPersonalToken).toHaveBeenCalledWith("annie_pat_secret");
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("pat-user");
            expect(res.headers.get("x-middleware-request-x-user-email")).toBe("pat@example.com");
            expect(res.headers.get("x-middleware-request-x-token-scope")).toBe("write");
            expect(Sentry.setUser).toHaveBeenCalledWith({ id: "pat-user" });
        });

        it("lets a token reach the MCP endpoint", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, scope: "read" });
            const res = await proxy(patRequest("/api/mcp", "POST"));
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-token-scope")).toBe("read");
        });

        it("lets a read-only token read scenes but refuses a write with 403", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, scope: "read" });
            expect((await proxy(patRequest("/api/nodes/n1/content"))).status).toBe(200);

            const res = await proxy(patRequest("/api/nodes/n1/content", "PUT"));
            expect(res.status).toBe(403);
            expect(await res.json()).toEqual({ error: "This API token is read-only" });
        });

        it.each([
            ["/api/account/api-tokens", "POST"],
            ["/api/projects", "GET"],
            ["/api/nodes-evil", "GET"],
            ["/settings", "GET"],
        ])("refuses %s %s with 403, even for a write token", async (path, method) => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            const res = await proxy(patRequest(path, method));
            expect(res.status).toBe(403);
            expect(await res.json()).toEqual({ error: "Personal API tokens can only access scenes" });
        });

        it("refuses a write token deleting a node with 403", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            const res = await proxy(patRequest("/api/nodes/n1", "DELETE"));
            expect(res.status).toBe(403);
            expect(await res.json()).toEqual({ error: "Personal API tokens can't delete scenes or chapters" });
        });

        it("lets a snapshots token post a location snapshot and nothing else", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, scope: "snapshots" });
            const ok = await proxy(patRequest("/api/projects/p1/locations/sunstone-keep/snapshots", "POST"));
            expect(ok.status).toBe(200);
            expect(ok.headers.get("x-middleware-request-x-user-id")).toBe("pat-user");
            expect(ok.headers.get("x-middleware-request-x-token-scope")).toBe("snapshots");

            for (const [path, method] of [["/api/nodes/n1/content", "GET"], ["/api/mcp", "POST"]]) {
                const res = await proxy(patRequest(path, method));
                expect(res.status).toBe(403);
                expect(await res.json()).toEqual({ error: "This API token can only post location snapshots" });
            }
        });

        it("lets a mark-sent token mark snapshot annotations sent and nothing else", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, scope: "mark-sent" });
            const ok = await proxy(patRequest("/api/projects/p1/snapshot-annotations/sent", "POST"));
            expect(ok.status).toBe(200);
            expect(ok.headers.get("x-middleware-request-x-token-scope")).toBe("mark-sent");

            for (const [path, method] of [
                ["/api/snapshot-annotations/a1", "PATCH"],
                ["/api/projects/p1/locations/sunstone-keep/snapshots", "POST"],
                ["/api/mcp", "POST"],
            ]) {
                const res = await proxy(patRequest(path, method));
                expect(res.status).toBe(403);
                expect(await res.json()).toEqual({ error: "This API token can only mark snapshot annotations sent" });
            }
        });

        it("refuses a write token on the snapshot route", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            const res = await proxy(patRequest("/api/projects/p1/locations/sunstone-keep/snapshots", "POST"));
            expect(res.status).toBe(403);
            expect(await res.json()).toEqual({ error: "Personal API tokens can only access scenes" });
        });

        it("returns 401 for an unknown or revoked token without trying it as an MCP token", async () => {
            const res = await proxy(patRequest("/api/nodes/n1/content"));
            expect(res.status).toBe(401);
            expect(verifyMcpToken).not.toHaveBeenCalled();
        });

        it("does not open /api/metrics to a personal token", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            const res = await proxy(patRequest("/api/metrics"));
            expect(res.status).toBe(401);
            expect(verifyPersonalToken).not.toHaveBeenCalled();
        });

        it("drops a client-supplied x-token-scope on the session branch", async () => {
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "user-123",
                email: "test@example.com",
                name: "Test",
            });
            const res = await proxy(createRequest("/api/projects", {
                headers: { "x-token-scope": "write" },
                cookies: { annie_session: "valid-jwt-token" },
            }));
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-token-scope")).toBeNull();
            vi.mocked(verifySessionToken).mockResolvedValue(null);
        });

        it("rate-limits each token in its own bucket", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            for (let i = 0; i < 60; i++) {
                await proxy(patRequest("/api/nodes/n1/content", "PUT"));
            }
            const limited = await proxy(patRequest("/api/nodes/n1/content", "PUT"));
            expect(limited.status).toBe(429);

            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, tokenId: "tok-other" });
            expect((await proxy(patRequest("/api/nodes/n1/content", "PUT"))).status).toBe(200);
        });

        it("does not spend rate-limit quota on refused requests", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({ ...writeToken, scope: "read" });
            for (let i = 0; i < 70; i++) {
                await proxy(patRequest("/api/nodes/n1/content", "PUT"));
            }
            vi.mocked(verifyPersonalToken).mockResolvedValue(writeToken);
            expect((await proxy(patRequest("/api/nodes/n1/content", "PUT"))).status).toBe(200);
        });
    });

    describe("CSP nonce injection", () => {
        it("sets Content-Security-Policy header on all passing responses", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            const csp = res.headers.get("Content-Security-Policy");
            expect(csp).toBeTruthy();
            // Core security guarantee: no unsafe-inline in script-src
            expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
            // Nonce directive is present
            expect(csp).toMatch(/script-src[^;]*'nonce-[A-Za-z0-9+/=_-]+'/);
        });

        it("does not allow Google's font hosts (fonts are self-hosted, SEC-32)", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            const csp = res.headers.get("Content-Security-Policy");
            expect(csp).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
        });

        it("forbids framing the app with frame-ancestors 'none'", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            const csp = res.headers.get("Content-Security-Policy") ?? "";
            expect(csp).toMatch(/(^|; )frame-ancestors 'none'(;|$)/);
        });

        it("sets Content-Security-Policy on authenticated responses", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "user-123",
                email: "test@example.com",
                name: "Test",
            });
            const req = createRequest("/api/projects", {
                cookies: { annie_session: "valid-jwt-token" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(200);
            const csp = res.headers.get("Content-Security-Policy");
            expect(csp).toBeTruthy();
            expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
        });

        it("allows the harper.js spell-check worker and WebAssembly without unsafe-eval", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            const csp = res.headers.get("Content-Security-Policy") ?? "";
            expect(csp).toMatch(/script-src[^;]*'wasm-unsafe-eval'/);
            expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/);
            expect(csp).toMatch(/worker-src 'self' blob:(;|$)/);
        });

        it("x-nonce request header matches nonce in Content-Security-Policy", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/projects"));

            // The nonce forwarded to the page (via request header rewrite)
            const xNonce = res.headers.get("x-middleware-request-x-nonce");
            // The nonce embedded in the CSP
            const csp = res.headers.get("Content-Security-Policy") ?? "";
            const nonceMatch = csp.match(/'nonce-([A-Za-z0-9+/=_-]+)'/);

            expect(xNonce).toBeTruthy();
            expect(nonceMatch).not.toBeNull();
            expect(xNonce).toBe(nonceMatch![1]);
        });

        it("style-src allows inline styles only by nonce or hash", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/projects"));
            const csp = res.headers.get("Content-Security-Policy") ?? "";
            const styleSrc = csp.match(/style-src [^;]*/)?.[0] ?? "";
            const scriptNonce = csp.match(/script-src[^;]*'nonce-([A-Za-z0-9+/=_-]+)'/)?.[1];

            expect(styleSrc).not.toContain("'unsafe-inline'");
            expect(scriptNonce).toBeTruthy();
            expect(styleSrc).toContain(`'nonce-${scriptNonce}'`);
        });

        it("library style hashes match the installed packages' CSS", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            const csp = res.headers.get("Content-Security-Policy") ?? "";
            const sha256 = (text: string) => createHash("sha256").update(text).digest("base64");

            // Both packages' exports maps block require.resolve of their files.
            for (const bundle of ["force-graph/dist/force-graph.mjs", "float-tooltip/dist/float-tooltip.mjs"]) {
                const source = readFileSync(path.join(process.cwd(), "node_modules", bundle), "utf8");
                const literal = source.match(/var css_248z = ("(?:[^"\\]|\\.)*");/);
                expect(literal, `${bundle} no longer declares css_248z`).not.toBeNull();
                expect(csp).toContain(`'sha256-${sha256(JSON.parse(literal![1]))}'`);
            }
            expect(csp).toContain(`'sha256-${sha256("")}'`);
        });

        it("sets Content-Security-Policy on proxy-generated 401s and redirects", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue(null);

            const unauthorized = await proxy(createRequest("/api/projects"));
            expect(unauthorized.status).toBe(401);
            expect(unauthorized.headers.get("Content-Security-Policy")).toContain("default-src 'self'");

            const redirect = await proxy(createRequest("/projects"));
            expect(redirect.status).toBe(307);
            expect(redirect.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
        });

        it("reports violations to the Sentry CSP endpoint derived from the DSN", async () => {
            vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://abc123@o42.ingest.us.sentry.io/7");
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            expect(res.headers.get("Content-Security-Policy")).toMatch(
                /; report-uri https:\/\/o42\.ingest\.us\.sentry\.io\/api\/7\/security\/\?sentry_key=abc123$/
            );
        });

        it("allows images from the configured R2 bucket origin only", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            vi.stubEnv("R2_ACCOUNT_ID", "");
            const without = (await proxy(createRequest("/api/health"))).headers.get("Content-Security-Policy") ?? "";
            expect(without).toMatch(/img-src 'self' data: blob: https:\/\/lh3\.googleusercontent\.com https:\/\/github\.com\/user-attachments\/;/);

            vi.stubEnv("R2_ACCOUNT_ID", "0123456789abcdef0123456789abcdef");
            const withStorage = (await proxy(createRequest("/api/health"))).headers.get("Content-Security-Policy") ?? "";
            expect(withStorage.match(/img-src [^;]*/)?.[0]).toMatch(/ https:\/\/0123456789abcdef0123456789abcdef\.r2\.cloudflarestorage\.com$/);
        });

        it("omits report-uri when no Sentry DSN is configured", async () => {
            vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            const res = await proxy(createRequest("/api/health"));
            expect(res.headers.get("Content-Security-Policy")).not.toContain("report-uri");
        });
    });

    describe("rate limiting", () => {
        it("returns 429 when JWT user exceeds chat rate limit", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "rate-test-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the chat limit (30 requests)
            for (let i = 0; i < 30; i++) {
                await proxy(createRequest("/api/chat", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 31st should be rate limited
            const req = createRequest("/api/chat", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("Retry-After")).toBeTruthy();
            expect(res.headers.get("X-RateLimit-Limit")).toBe("30");
            expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
        });

        it("returns 429 when Bearer token user exceeds chat rate limit", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            process.env.API_TOKEN = "test-token";

            for (let i = 0; i < 30; i++) {
                await proxy(createRequest("/api/chat", {
                    method: "POST",
                    headers: { authorization: "Bearer test-token" },
                }));
            }

            const req = createRequest("/api/chat", {
                method: "POST",
                headers: { authorization: "Bearer test-token" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
        });

        it("allows read API requests up to 120/min", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "read-test-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the read limit (120 requests)
            for (let i = 0; i < 120; i++) {
                await proxy(createRequest("/api/projects", {
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 121st should fail
            const req = createRequest("/api/projects", {
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("X-RateLimit-Limit")).toBe("120");
        });

        it("allows write API requests up to 60/min", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "write-test-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the write limit (60 requests)
            for (let i = 0; i < 60; i++) {
                await proxy(createRequest("/api/nodes/123", {
                    method: "PATCH",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 61st should fail
            const req = createRequest("/api/nodes/123", {
                method: "PATCH",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("X-RateLimit-Limit")).toBe("60");
        });

        it("returns 429 when project creation limit exceeded (100/hour)", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "project-create-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the project creation limit (100 requests)
            for (let i = 0; i < 100; i++) {
                await proxy(createRequest("/api/projects", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 101st should be rate limited
            const req = createRequest("/api/projects", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("X-RateLimit-Limit")).toBe("100");
        });

        it("returns 429 when feedback submission limit exceeded (5/hour)", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "feedback-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the feedback limit (5 requests)
            for (let i = 0; i < 5; i++) {
                await proxy(createRequest("/api/feedback", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 6th should be rate limited
            const req = createRequest("/api/feedback", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("X-RateLimit-Limit")).toBe("5");
        });

        it("ignores DISABLE_RATE_LIMIT on authenticated API routes in production", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "feedback-prod-user",
                email: "test@example.com",
                name: "Test",
            });
            vi.stubEnv("DISABLE_RATE_LIMIT", "true");
            vi.stubEnv("NODE_ENV", "production");
            try {
                const feedback = () => proxy(createRequest("/api/feedback", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
                for (let i = 0; i < 5; i++) await feedback();
                expect((await feedback()).status).toBe(429);
            } finally {
                vi.unstubAllEnvs();
            }
        });

        it("bypasses authenticated API limits with DISABLE_RATE_LIMIT outside production", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "feedback-dev-user",
                email: "test@example.com",
                name: "Test",
            });
            vi.stubEnv("DISABLE_RATE_LIMIT", "true");
            try {
                for (let i = 0; i < 6; i++) {
                    const res = await proxy(createRequest("/api/feedback", {
                        method: "POST",
                        cookies: { annie_session: "valid-jwt" },
                    }));
                    expect(res.status).toBe(200);
                }
            } finally {
                vi.unstubAllEnvs();
            }
        });

        it("returns 429 when project import limit exceeded (20/hour)", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "project-import-user",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the project import limit (20 requests)
            for (let i = 0; i < 20; i++) {
                await proxy(createRequest("/api/projects/import", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // 21st should be rate limited
            const req = createRequest("/api/projects/import", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(429);
            expect(res.headers.get("Retry-After")).toBeTruthy();
            expect(res.headers.get("X-RateLimit-Limit")).toBe("20");
            expect(res.headers.get("X-RateLimit-Remaining")).toBe("0");
        });

        it("project import limit does not affect other POST routes", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "project-import-separate",
                email: "test@example.com",
                name: "Test",
            });

            // Exhaust the import limit
            for (let i = 0; i < 20; i++) {
                await proxy(createRequest("/api/projects/import", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // A different POST route should still succeed (write bucket is separate)
            const req = createRequest("/api/other-route", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(200);
        });

        it("project create limit does not affect other POST routes", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "project-create-separate",
                email: "test@example.com",
                name: "Test",
            });

            // Send a few project creates (doesn't need to max out for this test)
            for (let i = 0; i < 5; i++) {
                await proxy(createRequest("/api/projects", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // POST to another endpoint should still work (uses write limit)
            const req = createRequest("/api/nodes/123", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            const res = await proxy(req);
            expect(res.status).toBe(200);
        });

        it("returns 429 when /api/auth/refresh is called more than 5 times per minute from the same IP", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const headers = { "x-real-ip": "1.2.3.4" };

            for (let i = 0; i < 5; i++) {
                await proxy(createRequest("/api/auth/refresh", { method: "POST", headers }));
            }

            const res = await proxy(createRequest("/api/auth/refresh", { method: "POST", headers }));
            expect(res.status).toBe(429);
            expect(res.headers.get("X-RateLimit-Limit")).toBe("5");
        });

        it("counts /api/auth/me in the per-IP auth bucket", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const headers = { "x-real-ip": "9.9.9.9" };

            for (let i = 0; i < 5; i++) {
                expect((await proxy(createRequest("/api/auth/me", { headers }))).status).toBe(200);
            }

            const res = await proxy(createRequest("/api/auth/me", { headers }));
            expect(res.status).toBe(429);
            expect(res.headers.get("Retry-After")).toBe("60");
            expect(res.headers.get("X-RateLimit-Limit")).toBe("5");
        });

        it("shares one per-IP auth bucket across /me, /refresh and /login", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const headers = { "x-real-ip": "7.7.7.7" };

            for (let i = 0; i < 3; i++) {
                expect((await proxy(createRequest("/api/auth/me", { headers }))).status).toBe(200);
            }
            for (let i = 0; i < 2; i++) {
                expect((await proxy(createRequest("/api/auth/refresh", { method: "POST", headers }))).status).toBe(200);
            }

            const res = await proxy(createRequest("/api/auth/login", { method: "POST", headers }));
            expect(res.status).toBe(429);
        });

        it("returns 429 with Retry-After once an IP exceeds 60/min on other public paths", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const headers = { "x-real-ip": "4.4.4.4" };

            for (let i = 0; i < 30; i++) {
                expect((await proxy(createRequest("/api/health", { headers }))).status).toBe(200);
                expect((await proxy(createRequest("/version.json", { headers }))).status).toBe(200);
            }

            const res = await proxy(createRequest("/login", { headers }));
            expect(res.status).toBe(429);
            expect(res.headers.get("Retry-After")).toBe("60");
            expect(res.headers.get("X-RateLimit-Limit")).toBe("60");

            const otherIp = await proxy(createRequest("/api/health", { headers: { "x-real-ip": "4.4.4.5" } }));
            expect(otherIp.status).toBe(200);
        });

        it("gives /oauth/token its own 10/min per-IP bucket", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const headers = { "x-real-ip": "3.3.3.3" };

            for (let i = 0; i < 10; i++) {
                expect((await proxy(createRequest("/oauth/token", { method: "POST", headers }))).status).toBe(200);
            }

            const res = await proxy(createRequest("/oauth/token", { method: "POST", headers }));
            expect(res.status).toBe(429);
            expect(res.headers.get("Retry-After")).toBe("60");
            expect(res.headers.get("X-RateLimit-Limit")).toBe("10");

            expect((await proxy(createRequest("/api/health", { headers }))).status).toBe(200);
        });

        it("ignores DISABLE_RATE_LIMIT on public paths in production", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.stubEnv("DISABLE_RATE_LIMIT", "true");
            vi.stubEnv("NODE_ENV", "production");
            try {
                const headers = { "x-real-ip": "2.2.2.2" };
                for (let i = 0; i < 5; i++) {
                    await proxy(createRequest("/api/auth/login", { method: "POST", headers }));
                }
                const res = await proxy(createRequest("/api/auth/login", { method: "POST", headers }));
                expect(res.status).toBe(429);
            } finally {
                vi.unstubAllEnvs();
            }
        });

        it("bypasses public-path limits with DISABLE_RATE_LIMIT outside production", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.stubEnv("DISABLE_RATE_LIMIT", "true");
            try {
                const headers = { "x-real-ip": "2.2.2.3" };
                for (let i = 0; i < 11; i++) {
                    expect((await proxy(createRequest("/oauth/token", { method: "POST", headers }))).status).toBe(200);
                }
            } finally {
                vi.unstubAllEnvs();
            }
        });

        it("ignores a spoofed x-forwarded-for when keying the auth rate limit", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            const refresh = (i: number) => createRequest("/api/auth/refresh", {
                method: "POST",
                headers: { "x-real-ip": "5.6.7.8", "x-forwarded-for": `10.0.0.${i}` },
            });

            for (let i = 0; i < 5; i++) {
                await proxy(refresh(i));
            }

            const res = await proxy(refresh(5));
            expect(res.status).toBe(429);
        });

        it("does not rate limit when auth is disabled", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(false);
            // A few requests should pass without rate limiting
            for (let i = 0; i < 5; i++) {
                const res = await proxy(createRequest("/api/chat", { method: "POST" }));
                expect(res.status).toBe(200);
            }
        });

        it("tracks chat and read/write limits separately", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "separate-test",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the chat limit (30 requests)
            for (let i = 0; i < 30; i++) {
                await proxy(createRequest("/api/chat", {
                    method: "POST",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // Chat should be blocked
            const chatReq = createRequest("/api/chat", {
                method: "POST",
                cookies: { annie_session: "valid-jwt" },
            });
            expect((await proxy(chatReq)).status).toBe(429);

            // But read API should still work
            const apiReq = createRequest("/api/projects", {
                cookies: { annie_session: "valid-jwt" },
            });
            expect((await proxy(apiReq)).status).toBe(200);
        });

        it("tracks read and write limits separately", async () => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "rw-separate-test",
                email: "test@example.com",
                name: "Test",
            });

            // Fill up the write limit (60 requests)
            for (let i = 0; i < 60; i++) {
                await proxy(createRequest(`/api/nodes/${i}`, {
                    method: "PATCH",
                    cookies: { annie_session: "valid-jwt" },
                }));
            }

            // Write should be blocked
            const writeReq = createRequest("/api/nodes/999", {
                method: "PATCH",
                cookies: { annie_session: "valid-jwt" },
            });
            expect((await proxy(writeReq)).status).toBe(429);

            // But read should still work
            const readReq = createRequest("/api/projects", {
                cookies: { annie_session: "valid-jwt" },
            });
            expect((await proxy(readReq)).status).toBe(200);
        });
    });

    describe("with REDIS_URL set", () => {
        beforeEach(() => {
            resetRedisClient();
            mockRedisEval.mockReset();
            mockRedisEval.mockResolvedValue([1, -1]);
            vi.stubEnv("REDIS_URL", "redis://localhost:6379");
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue({
                userId: "redis-user",
                email: "test@example.com",
                name: "Test",
            });
        });

        afterEach(() => {
            resetRedisClient();
        });

        it.each([
            ["auth", createRequest("/api/auth/login", { method: "POST" })],
            ["chat", createRequest("/api/chat", { method: "POST", cookies: { annie_session: "valid-jwt" } })],
            ["read", createRequest("/api/projects", { cookies: { annie_session: "valid-jwt" } })],
            ["write", createRequest("/api/nodes/1", { method: "PATCH", cookies: { annie_session: "valid-jwt" } })],
        ])("checks the %s bucket in Redis", async (bucket, req) => {
            const res = await proxy(req);

            expect(res.status).toBe(200);
            expect(mockRedisEval).toHaveBeenCalledTimes(1);
            expect(mockRedisEval.mock.calls[0][2]).toMatch(new RegExp(`^${bucket}:`));
        });
    });
    describe("the Punland dev site reading a game's export", () => {
        const EXPORT = "/api/projects/p1/game/export";
        const DEV = "https://punland-dev.pages.dev";

        beforeEach(() => vi.mocked(isAuthEnabled).mockReturnValue(true));

        it("answers the browser's preflight from the dev site, before authentication", async () => {
            const res = await proxy(createRequest(EXPORT, { method: "OPTIONS", headers: { origin: DEV } }));
            expect(res.status).toBe(204);
            expect(res.headers.get("access-control-allow-origin")).toBe(DEV);
            expect(res.headers.get("access-control-allow-headers")).toBe("Authorization, Content-Type");
            expect(res.headers.get("vary")).toBe("Origin");
        });

        it("lets the dev site keep a chat fixed in dev mode with its game-dev token, and nothing else", async () => {
            const CHATS = "/api/projects/p1/game/chats/cop";
            const preflight = await proxy(createRequest(CHATS, { method: "OPTIONS", headers: { origin: DEV } }));
            expect(preflight.status).toBe(204);
            expect(preflight.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT");
            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-dev", projectId: "p1" } as never);
            const kept = await proxy(createRequest(CHATS, { method: "POST", headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(kept.headers.get("x-middleware-next")).toBe("1");
            expect(kept.headers.get("access-control-allow-origin")).toBe(DEV);
            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-export", projectId: null } as never);
            const readOnly = await proxy(createRequest(CHATS, { method: "POST", headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(readOnly.status).toBe(403);
        });

        it("lets the dev site fix a stored line with its game-dev token", async () => {
            const LINES = "/api/projects/p1/game/lines";
            const preflight = await proxy(createRequest(LINES, { method: "OPTIONS", headers: { origin: DEV } }));
            expect(preflight.status).toBe(204);
            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-dev", projectId: "p1" } as never);
            const kept = await proxy(createRequest(LINES, { method: "POST", headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(kept.headers.get("x-middleware-next")).toBe("1");
            expect(kept.headers.get("access-control-allow-origin")).toBe(DEV);
        });

        it("refuses a game-dev token on another game or with no project, with CORS headers", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-dev", projectId: "p1" } as never);
            const other = await proxy(createRequest("/api/projects/p2/game/export", { headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(other.status).toBe(403);
            expect(other.headers.get("access-control-allow-origin")).toBe(DEV);
            expect(await other.json()).toEqual({ error: "This API token doesn't reach this game. Connect again from this game's Dev site page." });

            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-dev", projectId: null } as never);
            const legacy = await proxy(createRequest(EXPORT, { headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(legacy.status).toBe(403);
            expect(legacy.headers.get("access-control-allow-origin")).toBe(DEV);
        });

        it("lets the dev site read an auth error, so it can say to connect again", async () => {
            const res = await proxy(createRequest(EXPORT, { headers: { origin: DEV, authorization: "Bearer annie_pat_nope" } }));
            expect(res.status).toBe(401);
            expect(res.headers.get("access-control-allow-origin")).toBe(DEV);
        });

        it("lets a game-export token from the dev site through, readable to it", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValueOnce({ tokenId: "t1", userId: "u1", email: "e", scope: "game-export", projectId: null } as never);
            const res = await proxy(createRequest(EXPORT, { headers: { origin: DEV, authorization: "Bearer annie_pat_ok" } }));
            expect(res.headers.get("x-middleware-next")).toBe("1");
            expect(res.headers.get("access-control-allow-origin")).toBe(DEV);
        });

        it("gives no other origin, and no other route, cross-origin access", async () => {
            for (const [path, origin] of [[EXPORT, "https://archon-task-1.punland.pages.dev"], [EXPORT, "https://punland.pages.dev"], [EXPORT, "https://evil.example"], ["/api/projects/p1", DEV]]) {
                const res = await proxy(createRequest(path, { method: "OPTIONS", headers: { origin } }));
                expect(res.status, `${origin} ${path}`).not.toBe(204);
                expect(res.headers.get("access-control-allow-origin"), `${origin} ${path}`).toBeNull();
            }
        });
    });

    describe("cookie-authenticated writes come from Annie's own pages", () => {
        const session = { userId: "u1", email: "u1@example.com", name: "U" };

        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(isGoogleAuthMode).mockReturnValue(true);
            vi.mocked(verifySessionToken).mockResolvedValue(session as never);
            vi.stubEnv("APP_BASE_URL", "https://annie.interstellarai.net");
        });

        afterEach(() => {
            vi.mocked(verifySessionToken).mockResolvedValue(null);
            vi.mocked(verifyMcpToken).mockResolvedValue(null);
            vi.mocked(verifyPersonalToken).mockResolvedValue(null);
        });

        function write(headers: Record<string, string>, method = "POST", path = "/api/projects/p1/share") {
            return proxy(createRequest(path, { method, headers, cookies: { annie_session: "jwt" } }));
        }

        it("lets same-origin writes through", async () => {
            const res = await write({ "sec-fetch-site": "same-origin", origin: "https://annie.interstellarai.net" });
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("u1");
        });

        it("still lets a signed-in session delete a node", async () => {
            const res = await write({ "sec-fetch-site": "same-origin", origin: "https://annie.interstellarai.net" }, "DELETE", "/api/nodes/n1");
            expect(res.status).toBe(200);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBe("u1");
        });

        it.each(["POST", "PUT", "PATCH", "DELETE"])("refuses a %s whose fetch metadata is same-site", async (method) => {
            const res = await write({ "sec-fetch-site": "same-site", origin: "https://reli.interstellarai.net" }, method);
            expect(res.status).toBe(403);
            expect(res.headers.get("x-middleware-request-x-user-id")).toBeNull();
        });

        it("refuses a cross-site write", async () => {
            const res = await write({ "sec-fetch-site": "cross-site", origin: "https://evil.example" });
            expect(res.status).toBe(403);
        });

        it("judges by Origin when there is no fetch metadata", async () => {
            expect((await write({ origin: "https://reli.interstellarai.net" })).status).toBe(403);
            expect((await write({ origin: "null" })).status).toBe(403);
            expect((await write({ origin: "https://annie.interstellarai.net" })).status).toBe(200);
            expect((await write({ origin: "http://localhost:3000", host: "localhost:3000" })).status).toBe(200);
        });

        it("lets a request with neither header through (not from a browser page)", async () => {
            expect((await write({})).status).toBe(200);
        });

        it("leaves reads alone", async () => {
            const res = await write({ "sec-fetch-site": "same-site" }, "GET", "/api/projects");
            expect(res.status).toBe(200);
        });

        it("does not apply to bearer requests: MCP", async () => {
            vi.mocked(verifyMcpToken).mockResolvedValue({ userId: "u1", email: "u1@example.com", familyId: "fam-1" } as never);
            const res = await proxy(createRequest("/api/mcp", {
                method: "POST",
                headers: { authorization: "Bearer mcp-token", "sec-fetch-site": "cross-site", origin: "https://claude.ai" },
            }));
            expect(res.status).toBe(200);
        });

        it("does not apply to the dev site's export read", async () => {
            vi.mocked(verifyPersonalToken).mockResolvedValue({
                tokenId: "t", userId: "u1", email: "u1@example.com", scope: "game-export", projectId: null,
            });
            const res = await proxy(createRequest("/api/projects/p1/game/export", {
                headers: {
                    authorization: "Bearer annie_pat_x",
                    "sec-fetch-site": "cross-site",
                    origin: "https://punland-dev.pages.dev",
                },
            }));
            expect(res.status).toBe(200);
            expect(res.headers.get("access-control-allow-origin")).toBe("https://punland-dev.pages.dev");
        });

        it("does not apply to public paths such as the OAuth token endpoint", async () => {
            const res = await proxy(createRequest("/oauth/token", {
                method: "POST",
                headers: { "sec-fetch-site": "cross-site", origin: "https://claude.ai" },
                cookies: { annie_session: "jwt" },
            }));
            expect(res.status).toBe(200);
        });
    });

    describe("bad bearer tokens", () => {
        beforeEach(() => {
            vi.mocked(isAuthEnabled).mockReturnValue(true);
            vi.mocked(verifyPersonalToken).mockResolvedValue(null);
            vi.mocked(verifyMcpToken).mockResolvedValue(null);
        });

        it("answers 401, then 429 past the per-IP limit", async () => {
            const request = (ip: string) => createRequest("/api/nodes/n1", {
                headers: { authorization: "Bearer annie_pat_wrong", "x-real-ip": ip },
            });
            for (let i = 0; i < 20; i++) expect((await proxy(request("203.0.113.1"))).status).toBe(401);
            expect((await proxy(request("203.0.113.1"))).status).toBe(429);
            // Another IP is not affected.
            expect((await proxy(request("203.0.113.2"))).status).toBe(401);
        });

        it("counts other invalid bearer tokens too", async () => {
            const request = createRequest("/api/projects", {
                headers: { authorization: "Bearer not-a-token", "x-real-ip": "203.0.113.3" },
            });
            for (let i = 0; i < 20; i++) expect((await proxy(request)).status).toBe(401);
            expect((await proxy(request)).status).toBe(429);
        });
    });
});
