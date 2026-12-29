import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import {
    SESSION_COOKIE_NAME,
    verifyLegacySessionCookie,
    isAuthEnabled,
    isGoogleAuthMode,
    safeEqual,
} from "@/lib/auth";
import { verifySessionTokenNode } from "@/lib/auth-server";
import { verifyMcpToken } from "@/lib/oauth-tokens";
import { isMcpGrantActive } from "@/lib/mcp-grants";
import {
    PERSONAL_TOKEN_PREFIX,
    isPersonalTokenRequestAllowed,
    isUnder,
    verifyPersonalToken,
    type PersonalTokenScope,
} from "@/lib/personal-tokens";
import { env } from "@/lib/env";
import { checkRateLimit, isRateLimitBypassed, RATE_LIMITS } from "@/lib/rate-limit";
import type { RateLimitConfig } from "@/lib/rate-limit-config";
import { getClientIp } from "@/lib/client-ip";
import { devSiteCorsHeaders, isDevSiteExportRequest } from "@/lib/dev-site-cors";
import { isOwnOriginRequest, STATE_CHANGING_METHODS } from "@/lib/request-origin";
import { publicOrigin } from "@/lib/public-origin";

/**
 * Sentry's CSP report endpoint for the project named by the DSN
 * (https://<key>@<host>/<projectId> → https://<host>/api/<projectId>/security/?sentry_key=<key>).
 */
function sentryCspReportUri(dsn: string | undefined): string | null {
    if (!dsn) return null;
    try {
        const url = new URL(dsn);
        const projectId = url.pathname.split("/").filter(Boolean).pop();
        if (!url.username || !projectId) return null;
        return `${url.protocol}//${url.host}/api/${projectId}/security/?sentry_key=${url.username}`;
    } catch {
        return null;
    }
}


/** The R2 bucket's S3 origin, where location images' presigned URLs point; null when unset. */
function r2StorageOrigin(accountId: string | undefined): string | null {
    return accountId && /^[0-9a-f]{32}$/.test(accountId) ? `https://${accountId}.r2.cloudflarestorage.com` : null;
}

/**
 * force-graph and float-tooltip (story graph) inject their CSS through rollup's styleInject,
 * which offers no nonce hook and inserts an empty <style> before filling it. proxy.test.ts
 * recomputes these from node_modules, so a library upgrade that changes the CSS fails there.
 */
const LIBRARY_STYLE_HASHES = [
    "'sha256-jtRRMYY2VbEXuBKbHvqM1/fPT8vazFrEooXdvwUK4y8='", // force-graph dist/force-graph.mjs css_248z
    "'sha256-9xjtvxMT1ApHlgn9ohbh2FNfvK5Tqtzy94BjfXBeMSY='", // float-tooltip dist/float-tooltip.mjs css_248z
    "'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='", // the empty string styleInject inserts first
];

function buildCsp(nonce: string): string {
    const reportUri = sentryCspReportUri(process.env.NEXT_PUBLIC_SENTRY_DSN);
    // Location images redirect to presigned URLs on the bucket's origin, and CSP checks redirect targets.
    const storageOrigin = r2StorageOrigin(process.env.R2_ACCOUNT_ID);
    return [
        "default-src 'self'",
        // Nonce allows next-themes FOUC inline script; unsafe-inline removed (SEC-07).
        // wasm-unsafe-eval: the harper.js spell-check compiles WebAssembly (#1158).
        `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'`,
        // harper.js WorkerLinter spawns its worker from a blob: URL.
        "worker-src 'self' blob:",
        // No style= in server-rendered markup (client-side style props go through the CSSOM,
        // which CSP does not govern); library <style> tags carry the nonce or a pinned hash.
        `style-src 'self' 'nonce-${nonce}' ${LIBRARY_STYLE_HASHES.join(" ")}`,
        `img-src 'self' data: blob: https://lh3.googleusercontent.com https://github.com/user-attachments/${storageOrigin ? ` ${storageOrigin}` : ""}`,
        "font-src 'self'",
        "connect-src 'self' https://*.ingest.sentry.io https://*.ingest.us.sentry.io",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        ...(reportUri ? [`report-uri ${reportUri}`] : []),
    ].join("; ");
}

/** Paths that never require authentication. */
const PUBLIC_PATHS = [
    "/api/health",
    // Calendar clients cannot log in; the feed's unguessable token is its credential.
    "/api/calendar",
    "/api/auth/login",
    "/api/auth/logout",
    "/api/auth/google",
    "/api/auth/me",
    "/api/auth/refresh",
    "/login",
    "/landing",
    "/privacy",
    "/terms",
    "/dmca",
    "/.well-known/oauth-authorization-server",
    "/oauth/register",
    "/oauth/token",
    "/version.json",
    // The service worker precaches the offline page and serves it when the network is gone;
    // a logged-out install that got a redirect here would fail (#1735). It holds no data.
    "/offline",
];

const METRICS_PATH = "/api/metrics";

const AUTH_RATE_LIMITED_PATHS = new Set([
    "/api/auth/login",
    "/api/auth/refresh",
    "/api/auth/me",
    // Punland asks whether a Google sign-in is a collaborator (lib/punland-collaborator.ts).
    "/api/auth/google/collaborator",
]);

/**
 * Per-IP bucket for a public path, which has no user to key on. Paths that check
 * credentials or mint tokens get tighter buckets than the generic one.
 */
function publicPathLimit(pathname: string): { bucket: string; config: RateLimitConfig } {
    if (AUTH_RATE_LIMITED_PATHS.has(pathname)) return { bucket: "auth", config: RATE_LIMITS.auth };
    if (pathname === "/oauth/token") return { bucket: "oauth-token", config: RATE_LIMITS.oauthToken };
    return { bucket: "public", config: RATE_LIMITS.public };
}

function isPublicPath(pathname: string): boolean {
    return PUBLIC_PATHS.some(
        (p) => pathname === p || pathname.startsWith(p + "/")
    );
}

function makeRateLimitResponse(
    config: RateLimitConfig,
    retryAfterMs: number,
    resetMs: number
): NextResponse {
    const retryAfterSec = Math.ceil(retryAfterMs / 1000);
    return NextResponse.json(
        { error: "Too many requests. Please try again later." },
        {
            status: 429,
            headers: {
                "Retry-After": String(retryAfterSec),
                "X-RateLimit-Limit": String(config.limit),
                "X-RateLimit-Remaining": "0",
                "X-RateLimit-Reset": String(Math.ceil(resetMs / 1000)),
            },
        }
    );
}

/**
 * Apply per-user rate limiting on API routes.
 * - Chat: 30 req/min
 * - Read (GET): 120 req/min
 * - Write (POST/PATCH/DELETE): 60 req/min
 * - Project creation (POST /api/projects): 100/hour
 * - Project import (POST /api/projects/import): 20/hour
 * - Feedback submission (POST /api/feedback): 5/hour
 * Returns a 429 response if any limit is exceeded, or null if allowed.
 */
async function tryLimit(key: string, config: RateLimitConfig): Promise<NextResponse | null> {
    const result = await checkRateLimit(key, config);
    if (!result.allowed) return makeRateLimitResponse(config, result.retryAfterMs!, result.resetMs);
    return null;
}

async function applyRateLimit(
    request: NextRequest,
    userKey: string
): Promise<NextResponse | null> {
    const pathname = request.nextUrl.pathname;
    if (!pathname.startsWith("/api/")) return null;

    if (isRateLimitBypassed()) return null;

    const method = request.method;

    if (pathname === "/api/chat" || pathname.startsWith("/api/chat/"))
        return tryLimit(`chat:${userKey}`, RATE_LIMITS.chat);
    if (method === "POST" && pathname === "/api/projects")
        return tryLimit(`projectCreate:${userKey}`, RATE_LIMITS.projectCreate);
    if (method === "POST" && pathname === "/api/projects/import")
        return tryLimit(`projectImport:${userKey}`, RATE_LIMITS.projectImport);
    if (method === "POST" && pathname === "/api/feedback")
        return tryLimit(`feedback:${userKey}`, RATE_LIMITS.feedback);

    const isRead = method === "GET" || method === "HEAD";
    const config = isRead ? RATE_LIMITS.read : RATE_LIMITS.write;
    return tryLimit(`${isRead ? "read" : "write"}:${userKey}`, config);
}

/** Annie's own origins for the request-origin check: the public origin, when configured. */
function ownOrigins(): string[] {
    try {
        return [publicOrigin()];
    } catch {
        return [];
    }
}

/** A 401 for a bearer token that failed verification, or a 429 once its IP has sent too many. */
async function badToken(ip: string): Promise<NextResponse> {
    if (!isRateLimitBypassed()) {
        const result = await checkRateLimit(`badtoken:${ip}`, RATE_LIMITS.badToken);
        if (!result.allowed) return makeRateLimitResponse(RATE_LIMITS.badToken, result.retryAfterMs!, result.resetMs);
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

const OUT_OF_SCOPE_ERRORS: Record<PersonalTokenScope, string> = {
    read: "Personal API tokens can only access scenes",
    write: "Personal API tokens can only access scenes",
    snapshots: "This API token can only post location snapshots",
    "mark-sent": "This API token can only mark snapshot annotations sent",
    "game-export": "This API token can only read a game's export",
    "game-dev": "This API token can only read a game's export, keep its fixed chats and lines, and send reports",
};

/** Request headers that only the proxy may set. Anything the client sent is dropped. */
const IDENTITY_HEADERS = ["x-user-id", "x-user-email", "x-token-scope"] as const;

export async function proxy(request: NextRequest) {
    const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");
    const devSite = isDevSiteExportRequest(request.nextUrl.pathname, request.headers.get("origin"));
    // The browser asks before sending the dev site's token, with no credentials: answered here,
    // before authentication, and only for the export route from the dev site's origin.
    const res = devSite && request.method === "OPTIONS" ? new NextResponse(null, { status: 204 }) : await route(request, nonce);
    res.headers.set("Content-Security-Policy", buildCsp(nonce));
    // Every answer the dev site gets on that route is readable to it: the bundle, a refused
    // export's reasons, and the proxy's own 401/403/429.
    if (devSite) for (const [name, value] of Object.entries(devSiteCorsHeaders())) res.headers.set(name, value);
    return res;
}

async function route(request: NextRequest, nonce: string): Promise<NextResponse> {
    // Helper: NextResponse.next() with nonce injected into request headers.
    // Identity headers are never forwarded from the client; they are set here only from a
    // verified JWT/MCP session or personal API token (SEC-03).
    function nextWithNonce(identity?: {
        userId: string;
        email: string;
        scope?: PersonalTokenScope;
    }): NextResponse {
        const reqHeaders = new Headers(request.headers);
        for (const h of IDENTITY_HEADERS) reqHeaders.delete(h);
        if (identity) {
            reqHeaders.set("x-user-id", identity.userId);
            reqHeaders.set("x-user-email", identity.email);
            if (identity.scope) reqHeaders.set("x-token-scope", identity.scope);
        }
        reqHeaders.set("x-nonce", nonce);
        return NextResponse.next({ request: { headers: reqHeaders } });
    }

    // No auth configured → pass through (local dev mode)
    if (!isAuthEnabled()) {
        return nextWithNonce();
    }

    const { pathname } = request.nextUrl;

    // Public paths skip authentication, so they are throttled per IP before being let through.
    if (isPublicPath(pathname)) {
        // /offline is a static page the service worker precaches on install; a 429 there fails the
        // install, as it did under the staging E2E run's parallel requests from one IP (#1735).
        if (!isRateLimitBypassed() && pathname !== "/offline") {
            const { bucket, config } = publicPathLimit(pathname);
            const rateLimited = await tryLimit(`${bucket}:${getClientIp(request.headers)}`, config);
            if (rateLimited) return rateLimited;
        }
        return nextWithNonce();
    }

    // Check Authorization header (programmatic / MCP access)
    const apiToken = env.API_TOKEN;
    const authHeader = request.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

    // 1. Check static API_TOKEN (constant-time compare to prevent timing attacks).
    // In Google-auth mode every request must carry a user, so the userless static token
    // only reads metrics there (SEC-005).
    if (token && apiToken && safeEqual(token, apiToken) && (!isGoogleAuthMode() || pathname === METRICS_PATH)) {
        const rateLimited = await applyRateLimit(request, "apitoken");
        if (rateLimited) return rateLimited;
        return nextWithNonce();
    }

    // Metrics expose instance-wide counts and process internals, so the API_TOKEN bearer
    // is the only credential that may read them — no user session or MCP token (SEC-37).
    if (pathname === METRICS_PATH) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 2. Personal API token (annie_pat_…): acts as its user, confined by scope (scene/node REST
    // routes without DELETE and MCP for read/write, location snapshots, mark-sent, game-export,
    // or a single game's dev-site routes for game-dev).
    // Scope is checked before rate limiting so refused requests don't spend the token's quota.
    const clientIp = getClientIp(request.headers);

    if (token?.startsWith(PERSONAL_TOKEN_PREFIX)) {
        const pat = await verifyPersonalToken(token);
        if (!pat) return badToken(clientIp);

        const allowed = isPersonalTokenRequestAllowed(pathname, request.method, pat);
        if (allowed === "out-of-scope") {
            return NextResponse.json({ error: OUT_OF_SCOPE_ERRORS[pat.scope] }, { status: 403 });
        }
        if (allowed === "read-only") {
            return NextResponse.json({ error: "This API token is read-only" }, { status: 403 });
        }
        if (allowed === "other-game") {
            return NextResponse.json(
                { error: "This API token doesn't reach this game. Connect again from this game's Dev site page." },
                { status: 403 }
            );
        }
        if (allowed === "no-delete") {
            return NextResponse.json({ error: "Personal API tokens can't delete scenes or chapters" }, { status: 403 });
        }

        const rateLimited = await applyRateLimit(request, `pat:${pat.tokenId}`);
        if (rateLimited) return rateLimited;

        Sentry.setUser({ id: pat.userId });
        return nextWithNonce({ userId: pat.userId, email: pat.email, scope: pat.scope });
    }

    if (authHeader) {
        // 3. Check MCP OAuth access token (JWT with type: "mcp_access"): the user approved the
        // client for MCP tools only, so the token reaches nothing but the MCP endpoint (SEC-002).
        if (token) {
            const mcpSession = await verifyMcpToken(token, "mcp_access");
            if (mcpSession) {
                if (!isUnder(pathname, "/api/mcp")) {
                    return NextResponse.json(
                        { error: "MCP access tokens can only access the MCP endpoint" },
                        { status: 403 }
                    );
                }

                // The approval the token comes from must still stand (#1573): the user can revoke it
                // in Settings, and signing out revokes them all. A token from before grants were
                // recorded (or with no family) is refused too; the client refreshes, which records one.
                if (!mcpSession.familyId || !(await isMcpGrantActive(mcpSession.familyId, mcpSession.userId))) {
                    return badToken(clientIp);
                }

                const rateLimited = await applyRateLimit(request, mcpSession.userId);
                if (rateLimited) return rateLimited;

                Sentry.setUser({
                    id: mcpSession.userId,
                });

                return nextWithNonce({ userId: mcpSession.userId, email: mcpSession.email });
            }
        }

        // Invalid bearer token on API route → 401 immediately (429 past the per-IP limit)
        if (pathname.startsWith("/api/")) {
            return badToken(clientIp);
        }
    }

    // Check session cookie (browser access — JWT or legacy API_TOKEN HMAC cookie)
    const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (sessionCookie) {
        // A cookie-authenticated write to the API must be same-origin (src/lib/request-origin.ts).
        // Bearer requests (MCP, personal tokens, the dev site's export) were answered above.
        if (
            STATE_CHANGING_METHODS.has(request.method) &&
            pathname.startsWith("/api/") &&
            !isOwnOriginRequest(request.headers, ownOrigins())
        ) {
            return NextResponse.json({ error: "Cross-origin request refused" }, { status: 403 });
        }
        // Try JWT verification first (Google OAuth sessions)
        const session = await verifySessionTokenNode(sessionCookie);
        if (session) {
            // Rate limit by authenticated user ID
            const rateLimited = await applyRateLimit(request, session.userId);
            if (rateLimited) return rateLimited;

            // Set Sentry user context for error attribution
            Sentry.setUser({
                id: session.userId,
            });

            // Forward userId to route handlers via request headers
            return nextWithNonce({ userId: session.userId, email: session.email });
        }

        // Fall back to legacy API_TOKEN session cookie — userless, so refused in Google-auth mode (SEC-005)
        if (apiToken && !isGoogleAuthMode() && await verifyLegacySessionCookie(sessionCookie, apiToken)) {
            // Rate limit legacy sessions by token
            const rateLimited = await applyRateLimit(request, "apitoken");
            if (rateLimited) return rateLimited;
            return nextWithNonce();
        }
    }

    // Not authenticated — return 401 for API, redirect for pages
    if (pathname.startsWith("/api/")) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Unauthenticated root visitors see the landing page instead of login
    if (pathname === "/") {
        return NextResponse.redirect(new URL("/landing", request.url));
    }

    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", pathname + request.nextUrl.search);
    return NextResponse.redirect(loginUrl);
}

export const config = {
    matcher: [
        /*
         * Match all paths except Next.js internals and static assets:
         * - _next/static, _next/image
         * - favicon, icons, manifest, service worker, workbox
         * - the scripts sw.js imports (next-pwa's fallback-*.js, the custom worker-*.js and
         *   swe-worker-*.js): redirected to /login, they fail a logged-out install (#1735)
         * - public images at the root (icons, og-image): the worker precaches them, and through the
         *   proxy a logged-out fetch was redirected to /login and counted against its per-IP limit
         */
        "/((?!_next/static|_next/image|favicon\\.ico|favicon\\.png|icons/|manifest\\.json|sw\\.js|workbox-|fallback-|worker-|swe-worker-|[^/]+\\.(?:png|svg|ico)$).*)",
    ],
};
