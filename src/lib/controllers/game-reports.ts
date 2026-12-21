import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { NotFoundError, UserFacingError } from "@/lib/controllers/errors";
import { SIGNED_URL_TTL_SECONDS } from "@/lib/controllers/location-images";
import { processLocationImage } from "@/lib/location-images/process";
import { purgeImageFiles } from "@/lib/location-images/files";
import { createSignedUrl, downloadObject, uploadObject } from "@/lib/storage/object-storage";
import type { GameReportStatus, GameReportUpdate } from "@/schemas/game-reports";

/**
 * Reports sent from Punland's dev site while playtesting (#2005): the player's words, a screenshot
 * and the game's context (room, act, the chat open, a save). An agent lists the open ones over MCP,
 * acts on each and marks it done with a note of what it did.
 */

/** Storage paths stay server-side: no API or MCP response carries them. */
const publicFields = {
    id: true,
    projectId: true,
    text: true,
    context: true,
    width: true,
    height: true,
    status: true,
    note: true,
    createdAt: true,
    updatedAt: true,
} satisfies Prisma.GameReportSelect;

type ReportRow = Prisma.GameReportGetPayload<{ select: typeof publicFields }>;

export type GameReport = ReportRow & { hasScreenshot: boolean };

/** A report in a list: the context cut to what says where it was, not the save. */
export type GameReportSummary = Omit<GameReport, "context"> & { where: string };

function toPublic(row: ReportRow & { storagePath: string | null }): GameReport {
    const { storagePath, ...rest } = row;
    return { ...rest, hasScreenshot: storagePath !== null };
}

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** One line on where the player was: room, act, and whom they were talking to. */
export function reportWhere(context: Prisma.JsonValue): string {
    const c = typeof context === "object" && context !== null && !Array.isArray(context) ? (context as Record<string, unknown>) : {};
    const chat = typeof c.chat === "object" && c.chat !== null ? (c.chat as Record<string, unknown>) : null;
    const parts = [
        str(c.room) && `room ${str(c.room)}`,
        str(c.act) && `act ${str(c.act)}`,
        chat && str(chat.character) && `talking to ${str(chat.character)}`,
    ].filter((p): p is string => typeof p === "string");
    return parts.join(", ");
}

const select = { ...publicFields, storagePath: true } satisfies Prisma.GameReportSelect;

export class GameReportsController {
    /** Keeps a report; the screenshot, when there is one, is re-encoded to WebP and stored. */
    static async create(
        projectId: string,
        input: { text: string; context: Record<string, unknown>; screenshot: Buffer | null },
    ): Promise<GameReport> {
        // Kept as plain text: every place that shows it (React, MCP JSON) escapes it.
        const text = input.text.trim();
        if (text === "" && input.screenshot === null) throw new UserFacingError("A report needs a few words or a screenshot");
        let storagePath: string | null = null;
        let size: { width: number; height: number } | null = null;
        if (input.screenshot) {
            const image = await processLocationImage(input.screenshot);
            storagePath = `${projectId}/reports/${randomUUID()}.webp`;
            await uploadObject(storagePath, image.full, "image/webp");
            size = { width: image.width, height: image.height };
        }
        try {
            const row = await prisma.gameReport.create({
                data: {
                    projectId,
                    text,
                    context: input.context as Prisma.InputJsonObject,
                    storagePath,
                    width: size?.width ?? null,
                    height: size?.height ?? null,
                },
                select,
            });
            return toPublic(row);
        } catch (e) {
            if (storagePath) await purgeImageFiles([storagePath]);
            throw e;
        }
    }

    /** Newest first; `status` keeps only open or done ones. */
    static async list(projectId: string, options: { status?: GameReportStatus; limit?: number } = {}): Promise<GameReportSummary[]> {
        const rows = await prisma.gameReport.findMany({
            where: { projectId, ...(options.status && { status: options.status }) },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: Math.min(Math.max(options.limit ?? 50, 1), 200),
            select,
        });
        return rows.map((row) => {
            const { context, ...rest } = toPublic(row);
            return { ...rest, where: reportWhere(context) };
        });
    }

    static async get(reportId: string): Promise<GameReport> {
        const row = await prisma.gameReport.findUnique({ where: { id: reportId }, select });
        if (!row) throw new NotFoundError("Report not found");
        return toPublic(row);
    }

    static async projectId(reportId: string): Promise<string> {
        const row = await prisma.gameReport.findUnique({ where: { id: reportId }, select: { projectId: true } });
        if (!row) throw new NotFoundError("Report not found");
        return row.projectId;
    }

    static async update(reportId: string, changes: GameReportUpdate): Promise<GameReport> {
        await GameReportsController.projectId(reportId);
        const row = await prisma.gameReport.update({
            where: { id: reportId },
            data: {
                ...(changes.status !== undefined && { status: changes.status }),
                ...(changes.note !== undefined && { note: changes.note.trim() }),
            },
            select,
        });
        return toPublic(row);
    }

    /** A fresh signed URL for the screenshot, or null when the report has none. */
    static async screenshotUrl(reportId: string): Promise<string | null> {
        const row = await prisma.gameReport.findUnique({ where: { id: reportId }, select: { storagePath: true } });
        if (!row) throw new NotFoundError("Report not found");
        return row.storagePath ? createSignedUrl(row.storagePath, SIGNED_URL_TTL_SECONDS) : null;
    }

    /** The screenshot's bytes, for the MCP tool to hand the agent the picture itself. */
    static async screenshot(reportId: string): Promise<Buffer | null> {
        const row = await prisma.gameReport.findUnique({ where: { id: reportId }, select: { storagePath: true } });
        if (!row) throw new NotFoundError("Report not found");
        return row.storagePath ? downloadObject(row.storagePath) : null;
    }
}
