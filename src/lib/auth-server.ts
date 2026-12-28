/**
 * Server-only authentication utilities.
 *
 * Node.js ONLY — do NOT import this file in Edge Runtime or client components
 * (src/proxy.ts runs on Node.js and does import it). It imports from token-blocklist → db → pg, all of which
 * require Node.js built-ins.
 *
 * Edge-safe functions (JWT creation/verification without DB) live in auth.ts.
 */
import { isTokenRevoked, isTokenFamilyRevoked } from "@/lib/token-blocklist";
import { prisma } from "@/lib/db";
import {
    verifySessionToken,
    getJwtKey,
    JWT_ISSUER,
    JWT_AUDIENCE_REFRESH,
    REFRESH_MAX_AGE,
    isEmailAllowed,
} from "@/lib/auth";
import { SignJWT, jwtVerify, errors as JoseErrors } from "jose";
import { logger } from "@/lib/logger";

export type { SessionPayload } from "@/lib/auth";
export { createSessionToken, isEmailAllowed } from "@/lib/auth";

export interface RefreshPayload {
    userId: string;
    email: string;
    name: string;
    picture?: string;
    jti?: string;
    familyId?: string;
}

/**
 * Re-load a token subject from the User table before issuing new credentials.
 * Returns null when the account is gone or no longer passes ALLOWED_EMAILS.
 * DB errors propagate so callers fail closed with a server error.
 */
export async function getActiveUser(userId: string): Promise<RefreshPayload | null> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, name: true, picture: true },
    });
    if (!user || !isEmailAllowed(user.email)) return null;
    return {
        userId: user.id,
        email: user.email,
        name: user.name,
        picture: user.picture ?? undefined,
    };
}

export async function createRefreshToken(payload: RefreshPayload): Promise<string> {
    const key = await getJwtKey();
    return new SignJWT({ ...payload })
        .setProtectedHeader({ alg: "HS256" })
        .setIssuer(JWT_ISSUER)
        .setAudience(JWT_AUDIENCE_REFRESH)
        .setIssuedAt()
        .setExpirationTime(`${REFRESH_MAX_AGE}s`)
        .setJti(crypto.randomUUID())
        .sign(key);
}

/**
 * Signature and claims only — callers must enforce single use via claimToken
 * and family revocation themselves (the refresh route does).
 */
export async function verifyRefreshTokenClaims(token: string): Promise<RefreshPayload | null> {
    try {
        const key = await getJwtKey();
        const { payload } = await jwtVerify(token, key, {
            algorithms: ["HS256"],
            issuer: JWT_ISSUER,
            audience: JWT_AUDIENCE_REFRESH,
        });
        if (!payload.userId || !payload.email) return null;

        return {
            userId: payload.userId as string,
            email: payload.email as string,
            name: (payload.name as string) || "",
            picture: payload.picture as string | undefined,
            jti: payload.jti as string | undefined,
            familyId: payload.familyId as string | undefined,
        };
    } catch (err) {
        if (err instanceof JoseErrors.JOSEError) return null;
        logger.error("verifyRefreshTokenClaims: unexpected error", err);
        return null;
    }
}

export async function verifyRefreshToken(token: string): Promise<RefreshPayload | null> {
    const result = await verifyRefreshTokenClaims(token);
    if (!result) return null;
    try {
        if (result.jti && (await isTokenRevoked(result.jti))) return null;
        if (result.familyId && (await isTokenFamilyRevoked(result.familyId))) return null;
    } catch (blocklistErr) {
        // DB unavailable — fail-closed: reject the token rather than accept it with unknown revocation status
        logger.error("verifyRefreshToken: blocklist check failed, rejecting token as precaution", blocklistErr);
        return null;
    }
    return result;
}

export async function verifySessionTokenNode(token: string) {
    const session = await verifySessionToken(token);
    if (!session) return null;
    try {
        if (session.jti && (await isTokenRevoked(session.jti))) return null;
        if (session.familyId && (await isTokenFamilyRevoked(session.familyId))) return null;
    } catch (err) {
        logger.error("verifySessionTokenNode: unexpected error checking blocklist", err);
        return null; // fail-safe: treat as unverifiable
    }
    return session;
}
