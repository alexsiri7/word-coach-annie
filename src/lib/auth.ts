/**
 * Authentication utilities.
 *
 * Supports two auth modes:
 * 1. API_TOKEN — static token for programmatic/MCP access + legacy session cookie
 * 2. Google OAuth — JWT session cookie with user identity
 *
 * When neither API_TOKEN nor GOOGLE_CLIENT_ID is set, auth is disabled (local dev).
 */
import { SignJWT, jwtVerify, errors as JoseErrors } from "jose";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { authConfigurationProblems } from "../../scripts/auth-configuration.mjs";
import { MIN_SECRET_LENGTH, secretStrengthProblems } from "../../scripts/secret-strength.mjs";

const SESSION_COOKIE_NAME = "annie_session";
const REFRESH_COOKIE_NAME = "annie_refresh";
const SESSION_MAX_AGE = 60 * 60; // 1 hour — renewed through /api/auth/refresh
const REFRESH_MAX_AGE = 60 * 60 * 24 * 30; // 30 days — long-lived refresh token, verified only in Node.js (blocklist checked)

export { SESSION_COOKIE_NAME, REFRESH_COOKIE_NAME, SESSION_MAX_AGE, REFRESH_MAX_AGE };

export const JWT_ISSUER = "word-coach-annie";
export const JWT_AUDIENCE_SESSION = "word-coach-annie:session";
export const JWT_AUDIENCE_REFRESH = "word-coach-annie:refresh";

/** JWT payload shape for Google OAuth sessions. */
export interface SessionPayload {
    userId: string;
    email: string;
    name: string;
    picture?: string;
    jti?: string; // present on tokens created after the blocklist was added
    familyId?: string; // login lineage, revoked as a whole on sign-out or refresh-token reuse; absent on older tokens
    // Epoch seconds of the last sign-in or refresh-token use. Renewing from the session cookie alone
    // carries it unchanged, which bounds how long that can go on. Read from iat on older tokens.
    authTime?: number;
}

/**
 * Resolve the raw JWT secret string.
 * Falls back to "annie-dev-secret" only when auth is disabled (local dev).
 * Throws if auth is enabled but no secret is configured, or if the configured
 * secret is shorter than MIN_SECRET_LENGTH.
 */
export function resolveJwtSecret(): string {
    // Use only JWT_SECRET — do not reuse API_TOKEN or ENCRYPTION_KEY as a JWT seed.
    // Those serve distinct purposes and reuse allows key-confusion attacks.
    const secret = env.JWT_SECRET;
    const requirement = `Set JWT_SECRET to a random string of at least ${MIN_SECRET_LENGTH} characters.`;
    if (secret) {
        if (secretStrengthProblems({ JWT_SECRET: secret }).length > 0) {
            throw new Error(`JWT_SECRET is too short. ${requirement}`);
        }
        return secret;
    }
    if (isAuthEnabled()) {
        throw new Error(`JWT_SECRET is required when auth is enabled. ${requirement}`);
    }
    return "annie-dev-secret";
}

/**
 * Get the JWT signing key derived from JWT_SECRET (via resolveJwtSecret).
 * Returns a CryptoKey suitable for jose sign/verify.
 */
export async function getJwtKey(): Promise<CryptoKey> {
    const secret = resolveJwtSecret();
    const encoder = new TextEncoder();
    return crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign", "verify"]
    );
}

/**
 * Create a signed JWT for a user session.
 * Sets iss=JWT_ISSUER and aud=JWT_AUDIENCE_SESSION; verifySessionToken enforces both.
 */
export async function createSessionToken(payload: SessionPayload): Promise<string> {
    const key = await getJwtKey();
    return new SignJWT({ ...payload, authTime: payload.authTime ?? Math.floor(Date.now() / 1000) })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer(JWT_ISSUER)
        .setAudience(JWT_AUDIENCE_SESSION)
        .setIssuedAt()
        .setExpirationTime(`${SESSION_MAX_AGE}s`)
        .setJti(crypto.randomUUID())
        .sign(key);
}

/**
 * Verify and decode a JWT session token.
 * Returns the payload if valid, null if invalid/expired.
 */
export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
    try {
        const key = await getJwtKey();
        const { payload } = await jwtVerify(token, key, {
            algorithms: ["HS256"],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE_SESSION,
        });
        if (payload.userId && payload.email) {
            const session: SessionPayload = {
                userId: payload.userId as string,
                email: payload.email as string,
                name: (payload.name as string) || "",
                picture: payload.picture as string | undefined,
                jti: payload.jti as string | undefined,
                familyId: payload.familyId as string | undefined,
                authTime: (payload.authTime ?? payload.iat) as number | undefined,
            };

            // Signature and claims only, with no DB import. Anything that authenticates a request
            // must use verifySessionTokenNode (auth-server.ts), which also checks the blocklist.

            return session;
        }
        return null;
    } catch (err) {
        // Expected: expired, tampered, wrong issuer/audience/algorithm — treat as invalid.
        if (err instanceof JoseErrors.JOSEError) {
            return null;
        }
        // Unexpected: infrastructure failure (missing key, crypto error).
        logger.error("verifySessionToken: unexpected error during JWT verification", err);
        return null;
    }
}

const LEGACY_SESSION_VERSION = "v1";

function toHex(bytes: ArrayBuffer | Uint8Array): string {
    return Array.from(new Uint8Array(bytes))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}

async function signLegacySession(apiToken: string, issuedAt: string, nonce: string): Promise<string> {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(apiToken),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
    );
    const message = `annie-session:${LEGACY_SESSION_VERSION}:${issuedAt}:${nonce}`;
    return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

/**
 * Mint a legacy API_TOKEN session cookie: `v1.<issuedAt>.<nonce>.<hmac>`.
 * Each login gets a fresh nonce, and issuedAt (unix seconds) lets the server
 * enforce SESSION_MAX_AGE itself instead of trusting the browser's maxAge.
 * Rotating API_TOKEN invalidates every outstanding cookie.
 */
export async function createLegacySessionCookie(apiToken: string, now: number = Date.now()): Promise<string> {
    const issuedAt = String(Math.floor(now / 1000));
    const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
    const mac = await signLegacySession(apiToken, issuedAt, nonce);
    return `${LEGACY_SESSION_VERSION}.${issuedAt}.${nonce}.${mac}`;
}

/** Verify a cookie from createLegacySessionCookie: HMAC checked in constant time, age checked server-side. */
export async function verifyLegacySessionCookie(
    cookie: string,
    apiToken: string,
    now: number = Date.now()
): Promise<boolean> {
    const parts = cookie.split(".");
    if (parts.length !== 4) return false;
    const [version, issuedAt, nonce, mac] = parts;
    if (version !== LEGACY_SESSION_VERSION || !/^\d+$/.test(issuedAt) || !nonce) return false;
    if (Math.floor(now / 1000) - Number(issuedAt) > SESSION_MAX_AGE) return false;
    return safeEqual(mac, await signLegacySession(apiToken, issuedAt, nonce));
}

/**
 * Constant-time string comparison to prevent timing attacks on secrets.
 * Returns false when lengths differ (no timing info leaks there).
 * Pure JS implementation — works in Edge Runtime (no node:crypto).
 */
export function safeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

/** Check if auth is configured at all (any auth mode). */
export function isAuthEnabled(): boolean {
    return authConfigurationProblems(env).length === 0;
}

/**
 * True when ALLOWED_EMAILS lists `email` (case-insensitive). In Google-auth mode an unset or
 * empty list lets no one in (fail closed); in the single-user API_TOKEN mode, with no Google
 * sign-in, it lets everyone through as before.
 */
export function isEmailAllowed(email: string): boolean {
    const allowed = (env.ALLOWED_EMAILS ?? "")
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
    if (allowed.length === 0) return !isGoogleAuthMode();
    return allowed.includes(email.toLowerCase());
}

/** Returns true when Google OAuth is the active auth mode (multi-user deployments where every request must carry a user identity). */
export function isGoogleAuthMode(): boolean {
    return !!env.GOOGLE_CLIENT_ID;
}

const ALLOWED_REDIRECT_PATTERNS = [
    /^\/$/,
    /^\/settings(\/.*)?$/,
    /^\/setup(\/.*)?$/,
    /^\/project\/[a-zA-Z0-9_-]+(\/.*)?$/,
    /^\/read\/[a-zA-Z0-9_-]+(\/.*)?$/,
    /^\/universe(\/[a-zA-Z0-9_-]+(\/.*)?)?$/,
    /^\/tasks$/,
    /^\/opportunities(\/[a-zA-Z0-9_-]+)?$/,
    /^\/publishing$/,
    /^\/oauth\/authorize$/,
];

/**
 * Validate that a post-login redirect destination is an allowed app path.
 * Accepts only same-origin paths that match known user-facing routes.
 * Rejects cross-origin attempts, protocol injections, and unknown paths.
 */
export function isAllowedRedirect(path: string): boolean {
    if (!path) return false;
    if (!path.startsWith("/") || path.startsWith("//")) return false;
    if (path.includes("\\")) return false;

    const [pathname] = path.split("?");
    if (pathname.includes(":")) return false; // blocks javascript: and http:

    return ALLOWED_REDIRECT_PATTERNS.some((re) => re.test(pathname));
}
