/**
 * Personal API tokens: long-lived bearer credentials a user mints in Settings so another
 * app (e.g. a game's scene editor) can read or edit their scenes as them, a game's
 * build job can post location snapshots, or the story sync can mark the snapshot
 * annotations it exported sent.
 *
 * Verified by src/proxy.ts, which runs on the Node.js runtime. Only the SHA-256 hash of a
 * token is stored; the plaintext exists once, in the create response.
 */
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { isEmailAllowed } from "@/lib/auth";
import { apiPath } from "@/lib/api-path";

export { PERSONAL_TOKEN_SCOPES, isPersonalTokenScope } from "@/lib/personal-token-scopes";
export type { PersonalTokenScope } from "@/lib/personal-token-scopes";
import { isPersonalTokenScope, type PersonalTokenScope } from "@/lib/personal-token-scopes";

export const PERSONAL_TOKEN_PREFIX = "annie_pat_";

/** How stale lastUsedAt may get before a request rewrites it: at most one write per token per minute. */
const LAST_USED_RESOLUTION_MS = 60_000;

export interface PersonalTokenSummary {
    id: string;
    name: string;
    scope: string;
    projectId: string | null;
    hint: string;
    createdAt: Date;
    lastUsedAt: Date | null;
}

export interface VerifiedPersonalToken {
    tokenId: string;
    userId: string;
    email: string;
    scope: PersonalTokenScope;
    projectId: string | null;
}

export const PERSONAL_TOKEN_SUMMARY_SELECT = {
    id: true,
    name: true,
    scope: true,
    projectId: true,
    hint: true,
    createdAt: true,
    lastUsedAt: true,
} as const;

/** SHA-256 needs no salt here: the token carries 256 bits of randomness. */
export function hashPersonalToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

export async function createPersonalToken(
    userId: string,
    name: string,
    scope: PersonalTokenScope,
    projectId: string | null = null
): Promise<{ token: string; apiToken: PersonalTokenSummary }> {
    const token = PERSONAL_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const row = await prisma.apiToken.create({
        data: { userId, name, scope, projectId, tokenHash: hashPersonalToken(token), hint: token.slice(-4) },
        select: PERSONAL_TOKEN_SUMMARY_SELECT,
    });
    return { token, apiToken: row };
}

export async function listPersonalTokens(userId: string): Promise<PersonalTokenSummary[]> {
    return prisma.apiToken.findMany({
        where: { userId },
        orderBy: { createdAt: "desc" },
        select: PERSONAL_TOKEN_SUMMARY_SELECT,
    });
}

/** Returns false when no token with that id belongs to the user. */
export async function revokePersonalToken(userId: string, id: string): Promise<boolean> {
    const { count } = await prisma.apiToken.deleteMany({ where: { id, userId } });
    return count > 0;
}

/**
 * The identity a token acts as, or null when it is unknown, revoked, belongs to a deleted
 * account or one ALLOWED_EMAILS no longer lists. Fails closed on a database error.
 */
export async function verifyPersonalToken(token: string): Promise<VerifiedPersonalToken | null> {
    if (!token.startsWith(PERSONAL_TOKEN_PREFIX)) return null;
    let row;
    try {
        row = await prisma.apiToken.findUnique({
            where: { tokenHash: hashPersonalToken(token) },
            select: {
                id: true,
                scope: true,
                projectId: true,
                lastUsedAt: true,
                user: { select: { id: true, email: true } },
            },
        });
    } catch (error) {
        logger.error("Personal API token lookup failed", error);
        return null;
    }
    if (!row || !isEmailAllowed(row.user.email) || !isPersonalTokenScope(row.scope)) return null;

    const now = new Date();
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
        try {
            await prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: now } });
        } catch (error) {
            logger.warn("Failed to record personal API token use", { tokenId: row.id, error });
        }
    }

    return { tokenId: row.id, userId: row.user.id, email: row.user.email, scope: row.scope, projectId: row.projectId };
}

export function isUnder(pathname: string, prefix: string): boolean {
    return pathname === prefix || pathname.startsWith(prefix + "/");
}

/** POST /api/projects/{id}/locations/{slug}/snapshots: the one route a snapshots token reaches. */
export const SNAPSHOT_INGEST_PATH = /^\/api\/projects\/[^/]+\/(locations\/[^/]+|models\/[^/]+\/[^/]+)\/snapshots$/;

/** POST /api/projects/{id}/snapshot-annotations/sent: the one route a mark-sent token reaches. */
/** The one route a game-export token reaches: a game's bundle, read only. */
export const GAME_EXPORT_PATH = /^\/api\/projects\/[^/]+\/game\/export$/;

/**
 * GET /api/projects/{id}/game/version: a hash of the game's objects and nothing of their content, which
 * every token that reaches a project may read, so the engine's snapshot token can watch for changes.
 */
export const GAME_VERSION_PATH = /^\/api\/projects\/[^/]+\/game\/version$/;

/** POST /api/projects/{id}/game/chats/{character}: a chat fixed on the dev site, kept as a written-chat stage. */
export const GAME_CHATS_PATH = /^\/api\/projects\/[^/]+\/game\/chats\/[^/]+$/;

/** PUT /api/projects/{id}/game/objects/conversation/{id}: a conversation tree edited on the dev site. */
export const GAME_CONVERSATION_PATH = /^\/api\/projects\/[^/]+\/game\/objects\/conversation\/[^/]+$/;

/** POST /api/projects/{id}/game/lines: a cutscene's line fixed on the dev site, kept in the game's objects. */
export const GAME_LINES_PATH = /^\/api\/projects\/[^/]+\/game\/lines$/;

/** POST /api/projects/{id}/game/rules: what the story's own moments require and give, changed on the dev site. */
export const GAME_RULES_PATH = /^\/api\/projects\/[^/]+\/game\/rules$/;

/** POST /api/projects/{id}/game/reports: a report sent from the dev site while playtesting (#2005). */
export const GAME_REPORTS_PATH = /^\/api\/projects\/[^/]+\/game\/reports$/;

export const ANNOTATIONS_SENT_PATH = /^\/api\/projects\/[^/]+\/snapshot-annotations\/sent$/;

const GAME_DEV_ROUTES: ReadonlyArray<{ pattern: RegExp; methods: readonly string[] }> = [
    { pattern: GAME_VERSION_PATH, methods: ["GET", "HEAD"] },
    { pattern: GAME_EXPORT_PATH, methods: ["GET", "HEAD"] },
    { pattern: GAME_CHATS_PATH, methods: ["POST"] },
    { pattern: GAME_CONVERSATION_PATH, methods: ["PUT"] },
    { pattern: GAME_LINES_PATH, methods: ["POST"] },
    { pattern: GAME_RULES_PATH, methods: ["POST"] },
    { pattern: GAME_REPORTS_PATH, methods: ["POST"] },
];

/**
 * Read and write tokens reach only the scene/node REST routes and the MCP endpoint (whose
 * tools are filtered by scope in createServer); a read token may only GET or HEAD the REST
 * routes, and no personal token may DELETE under /api/nodes. A snapshots token may only post
 * location snapshots, a mark-sent token may only mark a project's snapshot annotations sent,
 * and a game-dev token is bound to its single projectId (tokens without one are refused).
 */
export function isPersonalTokenRequestAllowed(
    pathname: string,
    method: string,
    token: Pick<VerifiedPersonalToken, "scope" | "projectId">
): "ok" | "read-only" | "other-game" | "no-delete" | "out-of-scope" {
    const { scope, projectId } = token;
    // The dev site's token: reads the game's export/version, keeps chats, conversation trees, lines
    // and rules fixed in dev mode, and sends reports — confined to the single game in projectId.
    if (scope === "game-dev") {
        const route = GAME_DEV_ROUTES.find((r) => r.pattern.test(pathname));
        if (!route) return "out-of-scope";
        if (projectId === null || !isUnder(pathname, apiPath`/api/projects/${projectId}`)) {
            return "other-game";
        }
        return route.methods.includes(method) ? "ok" : "out-of-scope";
    }
    if ((method === "GET" || method === "HEAD") && GAME_VERSION_PATH.test(pathname)) return "ok";
    if (scope === "snapshots") {
        return method === "POST" && SNAPSHOT_INGEST_PATH.test(pathname) ? "ok" : "out-of-scope";
    }
    if (scope === "game-export") {
        return (method === "GET" || method === "HEAD") && GAME_EXPORT_PATH.test(pathname) ? "ok" : "out-of-scope";
    }
    if (scope === "mark-sent") {
        return method === "POST" && ANNOTATIONS_SENT_PATH.test(pathname) ? "ok" : "out-of-scope";
    }
    if (isUnder(pathname, "/api/mcp")) return "ok";
    if (isUnder(pathname, "/api/nodes")) {
        if (method === "GET" || method === "HEAD") return "ok";
        if (scope !== "write") return "read-only";
        if (method === "DELETE") return "no-delete";
        return "ok";
    }
    return "out-of-scope";
}
