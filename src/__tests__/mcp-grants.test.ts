import { describe, it, expect, vi, beforeEach } from "vitest";
import { createHash } from "crypto";
import { NextRequest } from "next/server";

// MCP grants (#1573) end to end against the database: a real authorization code exchange
// mints real tokens, then Settings lists and revokes the grant, and signing out revokes them all.

vi.hoisted(() => {
    process.env.JWT_SECRET ??= "test-jwt-secret-for-mcp-grants-0123456789";
});

vi.mock("@/lib/api-auth", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/api-auth")>();
    return { ...actual, getCurrentUserId: vi.fn(() => null as string | null) };
});

import { getCurrentUserId } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import { createAuthCode, registerClient } from "@/lib/oauth-store";
import { verifyMcpToken } from "@/lib/oauth-tokens";
import { isTokenFamilyRevoked } from "@/lib/token-blocklist";
import { isMcpGrantActive, revokeAllMcpGrants, touchMcpGrant } from "@/lib/mcp-grants";
import { POST as token } from "@/app/oauth/token/route";
import { GET } from "@/app/api/account/mcp-grants/route";
import { DELETE } from "@/app/api/account/mcp-grants/[id]/route";

const USER_ID = "grant-owner";
const CLIENT_ID = "grant-client";
const REDIRECT_URI = "http://localhost:4000/callback";
const VERIFIER = "grant-verifier-0123456789abcdefghijklmnopqrstuvwxyz";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

function tokenRequest(body: Record<string, string>): NextRequest {
    return new NextRequest("http://localhost/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

/** Approve the client as the user: returns its first access and refresh tokens and the grant's id. */
async function connect(): Promise<{ access: string; refresh: string; grantId: string }> {
    const { code } = await createAuthCode({
        userId: USER_ID,
        email: "owner@test.com",
        codeChallenge: CHALLENGE,
        codeChallengeMethod: "S256",
        redirectUri: REDIRECT_URI,
        clientId: CLIENT_ID,
    });
    const res = await token(
        tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI, client_id: CLIENT_ID, code_verifier: VERIFIER })
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    const verified = await verifyMcpToken(data.access_token, "mcp_access");
    return { access: data.access_token, refresh: data.refresh_token, grantId: verified!.familyId! };
}

function refresh(refreshToken: string) {
    return token(tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: CLIENT_ID }));
}

function settingsRequest(method: string): NextRequest {
    return new NextRequest("http://localhost/api/account/mcp-grants", { method, headers: { "x-csrf-protection": "1" } });
}

const revoke = (id: string) => DELETE(settingsRequest("DELETE"), { params: Promise.resolve({ id }) });

describe("MCP grants (#1573)", () => {
    beforeEach(async () => {
        await prisma.user.create({ data: { id: USER_ID, email: "owner@test.com", googleId: "google-grant-owner" } });
        await prisma.user.create({ data: { id: "someone-else", email: "else@test.com", googleId: "google-someone-else" } });
        await registerClient({
            client_id: CLIENT_ID,
            client_name: "Claude",
            redirect_uris: [REDIRECT_URI],
            grant_types: ["authorization_code", "refresh_token"],
            registered_at: Date.now(),
        });
        vi.mocked(getCurrentUserId).mockReturnValue(USER_ID);
    });

    it("lists an approved client by name, with when it was approved and last used", async () => {
        const { grantId } = await connect();

        const res = await GET(settingsRequest("GET"));

        expect(res.status).toBe(200);
        expect((await res.json()).grants).toEqual([
            { id: grantId, clientName: "Claude", createdAt: expect.any(String), lastUsedAt: expect.any(String) },
        ]);
    });

    it("revoking a client refuses its access token and its refresh token", async () => {
        const { access, refresh: refreshToken, grantId } = await connect();
        expect(await isMcpGrantActive(grantId, USER_ID)).toBe(true);

        expect((await revoke(grantId)).status).toBe(200);

        // The proxy's check for the access token, and the refresh itself.
        const verified = await verifyMcpToken(access, "mcp_access");
        expect(await isMcpGrantActive(verified!.familyId!, verified!.userId)).toBe(false);
        const res = await refresh(refreshToken);
        expect(res.status).toBe(400);
        expect((await res.json()).error).toBe("invalid_grant");
        expect((await (await GET(settingsRequest("GET"))).json()).grants).toEqual([]);
    });

    it("a refresh after revoking does not bring the grant back", async () => {
        const { refresh: refreshToken, grantId } = await connect();
        await revoke(grantId);

        await refresh(refreshToken);

        expect(await prisma.mcpGrant.count()).toBe(0);
        expect(await touchMcpGrant(grantId, USER_ID, CLIENT_ID)).toBe(false);
        expect(await prisma.mcpGrant.count()).toBe(0);
    });

    it("a refresh keeps the grant and its new tokens work", async () => {
        const { refresh: refreshToken, grantId } = await connect();

        const res = await refresh(refreshToken);

        expect(res.status).toBe(200);
        const verified = await verifyMcpToken((await res.json()).access_token, "mcp_access");
        expect(verified!.familyId).toBe(grantId);
        expect(await isMcpGrantActive(grantId, USER_ID)).toBe(true);
    });

    it("a family minted before grants existed gets its grant at its next refresh", async () => {
        const familyId = "family-from-before-grants";
        expect(await isMcpGrantActive(familyId, USER_ID)).toBe(false);

        expect(await touchMcpGrant(familyId, USER_ID, CLIENT_ID)).toBe(true);

        expect(await isMcpGrantActive(familyId, USER_ID)).toBe(true);
    });

    it("a grant does not stand for another user's token", async () => {
        const { grantId } = await connect();
        expect(await isMcpGrantActive(grantId, "someone-else")).toBe(false);
    });

    it("another user cannot revoke the grant", async () => {
        const { grantId } = await connect();
        vi.mocked(getCurrentUserId).mockReturnValue("someone-else");

        expect((await revoke(grantId)).status).toBe(404);

        expect(await isMcpGrantActive(grantId, USER_ID)).toBe(true);
        expect(await isTokenFamilyRevoked(grantId)).toBe(false);
    });

    it("signing out revokes every grant the user has, and no one else's", async () => {
        const first = await connect();
        const second = await connect();
        await touchMcpGrant("other-users-family", "someone-else", CLIENT_ID);

        expect(await revokeAllMcpGrants(USER_ID)).toBe(2);

        for (const { refresh: refreshToken, grantId } of [first, second]) {
            expect(await isMcpGrantActive(grantId, USER_ID)).toBe(false);
            expect((await refresh(refreshToken)).status).toBe(400);
        }
        expect(await isMcpGrantActive("other-users-family", "someone-else")).toBe(true);
    });

    it("the routes refuse a request without a signed-in user", async () => {
        vi.mocked(getCurrentUserId).mockReturnValue(null);
        expect((await GET(settingsRequest("GET"))).status).toBe(401);
        expect((await revoke("anything")).status).toBe(401);
    });

    it("revoking needs the CSRF header", async () => {
        const { grantId } = await connect();
        const res = await DELETE(
            new NextRequest("http://localhost/api/account/mcp-grants", { method: "DELETE" }),
            { params: Promise.resolve({ id: grantId }) }
        );
        expect(res.status).toBe(403);
        expect(await isMcpGrantActive(grantId, USER_ID)).toBe(true);
    });

    it("deleting the account removes its grants", async () => {
        const { grantId } = await connect();
        await prisma.user.delete({ where: { id: USER_ID } });
        expect(await isMcpGrantActive(grantId, USER_ID)).toBe(false);
    });
});
