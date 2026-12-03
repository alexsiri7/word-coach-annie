import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { env } from "@/lib/env";

/**
 * Punland's dev site is for Annie's collaborators (punland openspec `accounts`, "Dev site for
 * collaborators"). Punland's API asks here, server to server, whether the Google account a person
 * just signed in with is on ALLOWED_EMAILS, so the list lives in one place. The question carries
 * that person's Google ID token as its credential (Punland signs in with this app's Google client),
 * so there is no shared secret, and the answer is only about the account whose token was sent.
 *
 * Fails closed: an unset ALLOWED_EMAILS allows no one here (nor, with Google sign-in, into Annie).
 */

const GOOGLE_ISSUERS = ["accounts.google.com", "https://accounts.google.com"];
let googleKeys: JWTVerifyGetKey | null = null;

function defaultKeys(): JWTVerifyGetKey {
    googleKeys ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
    return googleKeys;
}

export type CollaboratorAnswer = { allowed: boolean } | { invalid: true };

export async function isCollaborator(
    credential: string,
    keys: JWTVerifyGetKey = defaultKeys(),
): Promise<CollaboratorAnswer> {
    const clientId = env.GOOGLE_CLIENT_ID;
    if (!clientId) return { allowed: false };
    let email: unknown;
    try {
        const { payload } = await jwtVerify(credential, keys, {
            audience: clientId,
            issuer: GOOGLE_ISSUERS,
            algorithms: ["RS256"],
            requiredClaims: ["exp", "sub", "email"],
        });
        if (payload.email_verified !== true) return { invalid: true };
        email = payload.email;
    } catch {
        return { invalid: true };
    }
    if (typeof email !== "string" || !env.ALLOWED_EMAILS) return { allowed: false };
    const allowed = env.ALLOWED_EMAILS.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
    return { allowed: allowed.includes(email.toLowerCase()) };
}
