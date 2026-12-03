import { describe, it, expect, beforeAll, beforeEach, afterEach } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWTVerifyGetKey } from "jose";
import { isCollaborator } from "@/lib/punland-collaborator";

// Punland's dev site asks whether a Google sign-in is on ALLOWED_EMAILS, with the ID token as the
// credential. A fake Google: our own key pair, served as the JWKS.
let keys: JWTVerifyGetKey;
let privateKey: CryptoKey;

beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" };
    keys = createLocalJWKSet({ keys: [jwk] });
});

async function token(claims: Record<string, unknown> = {}, aud = "client-1", exp = "1h"): Promise<string> {
    return new SignJWT({ email: "alice@example.com", email_verified: true, ...claims })
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer("https://accounts.google.com")
        .setAudience(aud)
        .setSubject("123")
        .setIssuedAt()
        .setExpirationTime(exp)
        .sign(privateKey);
}

describe("isCollaborator", () => {
    const saved = { ...process.env };
    beforeEach(() => {
        process.env.GOOGLE_CLIENT_ID = "client-1";
        process.env.ALLOWED_EMAILS = "Alice@Example.com, bob@example.com";
    });
    afterEach(() => {
        process.env = { ...saved };
    });

    it("allows a listed account, case-insensitively", async () => {
        expect(await isCollaborator(await token(), keys)).toEqual({ allowed: true });
    });

    it("answers no for an account not on the list", async () => {
        expect(await isCollaborator(await token({ email: "carol@example.com" }), keys)).toEqual({ allowed: false });
    });

    it("allows no one when ALLOWED_EMAILS is unset (fails closed)", async () => {
        delete process.env.ALLOWED_EMAILS;
        expect(await isCollaborator(await token(), keys)).toEqual({ allowed: false });
    });

    it("refuses a token for another client, expired, unverified or forged", async () => {
        expect(await isCollaborator(await token({}, "someone-else"), keys)).toEqual({ invalid: true });
        expect(await isCollaborator(await token({}, "client-1", "-1m"), keys)).toEqual({ invalid: true });
        expect(await isCollaborator(await token({ email_verified: false }), keys)).toEqual({ invalid: true });
        expect(await isCollaborator("not.a.jwt", keys)).toEqual({ invalid: true });
    });
});
