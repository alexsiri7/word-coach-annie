/**
 * MCP grants (#1573, SEC-017): the MCP clients a user approved, one row per approval.
 *
 * A grant's id is its approval's token family (familyId in the MCP JWTs, src/lib/oauth-tokens.ts),
 * so a grant stands for every access and refresh token that approval led to. src/proxy.ts refuses
 * an access token whose grant is gone, and /oauth/token refuses to refresh a revoked family.
 * Revoking deletes the grant and blocklists its family, so a refresh in flight cannot bring it back.
 *
 * Families minted before grants existed get theirs at their next refresh; until then their access
 * tokens are refused, and the client refreshes, which records the grant.
 *
 * Node.js only, like src/lib/token-blocklist.ts.
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { REFRESH_TOKEN_TTL } from "@/lib/oauth-tokens";
import { isTokenFamilyRevoked, revokeTokenFamily } from "@/lib/token-blocklist";

/** How stale lastUsedAt may get before a request rewrites it: at most one write per grant per minute. */
const LAST_USED_RESOLUTION_MS = 60_000;

export interface McpGrantSummary {
    id: string;
    clientName: string;
    createdAt: Date;
    lastUsedAt: Date;
}

/** Record an approval: called when an authorization code becomes the family's first tokens. */
export async function createMcpGrant(familyId: string, userId: string, clientId: string): Promise<void> {
    await prisma.mcpGrant.create({ data: { id: familyId, userId, clientId } });
}

/**
 * Mark a family's grant used at a refresh, creating it for a family minted before grants existed.
 * Returns false, leaving no grant, when the family is revoked: the check follows the write, and a
 * revocation blocklists the family before it deletes the grant, so a revocation racing this refresh
 * either is seen here or deletes the row written here. Throws on a database error.
 */
export async function touchMcpGrant(familyId: string, userId: string, clientId: string): Promise<boolean> {
    const now = new Date();
    await prisma.mcpGrant.upsert({
        where: { id: familyId },
        create: { id: familyId, userId, clientId, lastUsedAt: now },
        update: { lastUsedAt: now },
    });
    if (await isTokenFamilyRevoked(familyId)) {
        await prisma.mcpGrant.deleteMany({ where: { id: familyId } });
        return false;
    }
    return true;
}

/**
 * Whether an access token's grant still stands: it exists and belongs to the token's user.
 * Records the use at most once a minute. Fails closed: a database error is a refusal.
 */
export async function isMcpGrantActive(familyId: string, userId: string): Promise<boolean> {
    let grant;
    try {
        grant = await prisma.mcpGrant.findUnique({ where: { id: familyId }, select: { userId: true, lastUsedAt: true } });
    } catch (error) {
        logger.error("MCP grant lookup failed", error);
        return false;
    }
    if (!grant || grant.userId !== userId) return false;

    const now = new Date();
    if (now.getTime() - grant.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
        try {
            await prisma.mcpGrant.update({ where: { id: familyId }, data: { lastUsedAt: now } });
        } catch (error) {
            // A grant revoked between the read and this write: the next request is refused anyway.
            logger.warn("Failed to record MCP grant use", { grantId: familyId, error });
        }
    }
    return true;
}

export interface McpGrantRecord extends McpGrantSummary {
    clientId: string;
}

const MCP_GRANT_SELECT = {
    id: true,
    clientId: true,
    createdAt: true,
    lastUsedAt: true,
} satisfies Prisma.McpGrantSelect;

/** Resolve registered client names for a list of client IDs. */
async function mcpClientNames(clientIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(clientIds)];
    const clients = unique.length
        ? await prisma.oAuthClient.findMany({ where: { id: { in: unique } }, select: { id: true, clientName: true } })
        : [];
    return new Map(clients.map((c) => [c.id, c.clientName]));
}

/** Query approved grants with their registered client names resolved (empty string when missing). */
export async function queryMcpGrants(
    where: Prisma.McpGrantWhereInput,
    orderBy: Prisma.McpGrantOrderByWithRelationInput | Prisma.McpGrantOrderByWithRelationInput[],
): Promise<McpGrantRecord[]> {
    const grants = await prisma.mcpGrant.findMany({ where, orderBy, select: MCP_GRANT_SELECT });
    const names = await mcpClientNames(grants.map((g) => g.clientId));
    return grants.map((g) => ({
        ...g,
        clientName: names.get(g.clientId) ?? "",
    }));
}

/** The user's grants, most recently used first, each named by its client's registered name. */
export async function listMcpGrants(userId: string): Promise<McpGrantSummary[]> {
    const grants = await queryMcpGrants({ userId }, { lastUsedAt: "desc" });
    return grants.map(({ clientId: _, ...summary }) => summary);
}

/** The blocklist row must outlive every token of the family: the newest refresh token is at most this old. */
const familyRevocationExpiry = () => new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);

/**
 * Revoke one of the user's grants: its family is blocklisted first, then the grant deleted, so no
 * refresh can land in between and record it again. Returns false when the user has no such grant.
 */
export async function revokeMcpGrant(userId: string, grantId: string): Promise<boolean> {
    const grant = await prisma.mcpGrant.findFirst({ where: { id: grantId, userId }, select: { id: true } });
    if (!grant) return false;
    await revokeTokenFamily(grant.id, userId, familyRevocationExpiry());
    await prisma.mcpGrant.deleteMany({ where: { id: grant.id, userId } });
    return true;
}

/** Revoke every grant the user has (signing out). Returns how many were revoked. */
export async function revokeAllMcpGrants(userId: string): Promise<number> {
    const grants = await prisma.mcpGrant.findMany({ where: { userId }, select: { id: true } });
    const expiresAt = familyRevocationExpiry();
    for (const grant of grants) {
        await revokeTokenFamily(grant.id, userId, expiresAt);
    }
    if (grants.length) {
        await prisma.mcpGrant.deleteMany({ where: { userId, id: { in: grants.map((g) => g.id) } } });
    }
    return grants.length;
}
