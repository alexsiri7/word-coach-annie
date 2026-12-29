import { randomBytes } from "crypto";
import { isEmailAllowed } from "@/lib/auth";
import { encrypt, isEncrypted, readEncrypted } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { buildCalendar, type CalendarEvent } from "@/lib/ics";
import { NotFoundError } from "@/lib/controllers/errors";
import { apiPath } from "@/lib/api-path";
import { feedTokenHash } from "../../../scripts/encryption-keyring.mjs";

export const CALENDAR_NAME = "Annie — submission deadlines";

/** 256 bits: the URL is the only credential a calendar client can present. */
function newToken(): string {
    return randomBytes(32).toString("base64url");
}

/** Both stored forms of a token; every write goes through here so they cannot diverge. */
function storedToken(token: string) {
    return { calendarFeedToken: encrypt(token), calendarFeedTokenHash: feedTokenHash(token) };
}

/**
 * Decrypt a stored feed token, rewriting it under the current key when it was
 * read with a previous one. Null when no configured key decrypts it.
 */
export function readFeedToken(user: { id: string; calendarFeedToken: string }): Promise<string | null> {
    return readEncrypted(user.calendarFeedToken, {
        field: "User.calendarFeedToken",
        // Compare-and-swap: a regenerate that already replaced the token wins.
        rewrite: (reencrypted) => prisma.user.updateMany({
            where: { id: user.id, calendarFeedToken: user.calendarFeedToken },
            data: { calendarFeedToken: reencrypted },
        }),
    });
}

/**
 * The token to show in Settings, made to match what the feed looks up. A release
 * that stores tokens in plaintext (during a deploy, or after a rollback) leaves
 * the hash missing or pointing at the token it replaced.
 */
async function showStoredToken(userId: string, stored: string): Promise<string | null> {
    const token = await readFeedToken({ id: userId, calendarFeedToken: stored });
    if (token !== null && !isEncrypted(stored)) {
        await prisma.user.updateMany({
            where: { id: userId, calendarFeedToken: stored },
            // With no key to encrypt under, the token stays as it is and only the hash is set.
            data: env.ENCRYPTION_KEY ? storedToken(token) : { calendarFeedTokenHash: feedTokenHash(token) },
        });
    }
    return token;
}

/** The body of GET and POST /api/account/calendar-feed. */
export type CalendarFeedResponse = { feedPath: string | null };

export function feedPath(token: string): string {
    return apiPath`/api/calendar/opportunities/${token}.ics`;
}

type FeedOpportunity = {
    id: string;
    title: string;
    closeDate: Date;
    updatedAt: Date;
    rulesUrl: string | null;
    entryFee: string | null;
    wordLimit: number | null;
    lineLimit: number | null;
    genreRestrictions: string | null;
    provider: { name: string };
};

/** Self-contained enough that the reminder answers "what does this entry need?" on its own. */
function describe(opportunity: FeedOpportunity): string {
    const lines: string[] = [];
    if (opportunity.rulesUrl) lines.push(`Rules: ${opportunity.rulesUrl}`);
    if (opportunity.entryFee) lines.push(`Entry fee: ${opportunity.entryFee}`);
    if (opportunity.wordLimit !== null) lines.push(`Word limit: ${opportunity.wordLimit}`);
    if (opportunity.lineLimit !== null) lines.push(`Line limit: ${opportunity.lineLimit}`);
    if (opportunity.genreRestrictions) lines.push(`Genres: ${opportunity.genreRestrictions}`);
    return lines.join("\n");
}

function toEvent(opportunity: FeedOpportunity, origin: string): CalendarEvent {
    return {
        // Derived from the opportunity id, so an edited close date moves this event
        // instead of leaving a duplicate behind.
        uid: `opportunity-${opportunity.id}@word-coach-annie`,
        stamp: opportunity.updatedAt,
        date: opportunity.closeDate,
        summary: `${opportunity.title} — ${opportunity.provider.name}`,
        description: describe(opportunity),
        url: `${origin}/opportunity/${opportunity.id}`,
    };
}

export class CalendarFeedController {
    /**
     * The token is minted on first read rather than at signup, so accounts created
     * before the feed existed get one the moment they open Settings.
     * Returns null when a token exists but no configured key decrypts it: it still
     * serves existing subscriptions, so it is not replaced.
     */
    static async getOrCreateToken(userId: string): Promise<string | null> {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { calendarFeedToken: true },
        });
        if (!user) throw new NotFoundError("User not found");
        if (user.calendarFeedToken) {
            return showStoredToken(userId, user.calendarFeedToken);
        }

        // Conditional on the column still being null, so a concurrent mint wins outright
        // rather than both callers handing out a token only one of them persisted.
        const token = newToken();
        const { count } = await prisma.user.updateMany({
            where: { id: userId, calendarFeedToken: null },
            data: storedToken(token),
        });
        if (count > 0) return token;

        const committed = await prisma.user.findUnique({
            where: { id: userId },
            select: { calendarFeedToken: true },
        });
        if (!committed?.calendarFeedToken) throw new NotFoundError("User not found");
        return showStoredToken(userId, committed.calendarFeedToken);
    }

    /** Regenerating invalidates the previous URL — subscriptions using it stop resolving. */
    static async regenerateToken(userId: string): Promise<string> {
        const token = newToken();
        await prisma.user.update({ where: { id: userId }, data: storedToken(token) });
        return token;
    }

    /**
     * Renders the current state of every opportunity that is not closed. Nothing is
     * stored, so a closed or deleted opportunity simply stops appearing on the next refresh.
     * Returns null when no account owns the token, the token has been replaced, or its owner
     * is no longer in ALLOWED_EMAILS.
     */
    static async renderOpportunityFeed(token: string, origin: string): Promise<string | null> {
        const user = await prisma.user.findUnique({
            where: { calendarFeedTokenHash: feedTokenHash(token) },
            select: { id: true, email: true, calendarFeedToken: true },
        });
        if (!user || !isEmailAllowed(user.email)) return null;
        // A different plaintext token means this one was replaced by a release that does not
        // maintain the hash.
        const stored = user.calendarFeedToken;
        if (stored && !isEncrypted(stored) && stored !== token) return null;

        const opportunities = await prisma.opportunity.findMany({
            where: { userId: user.id, status: { not: "closed" } },
            orderBy: { closeDate: "asc" },
            include: { provider: { select: { name: true } } },
        });

        return buildCalendar(
            CALENDAR_NAME,
            opportunities.map((opportunity) => toEvent(opportunity, origin))
        );
    }
}
