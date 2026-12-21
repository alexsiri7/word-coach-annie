import { z } from "zod";

export const GAME_REPORT_STATUSES = ["open", "done"] as const;
export const GameReportStatusSchema = z.enum(GAME_REPORT_STATUSES);
export type GameReportStatus = z.infer<typeof GameReportStatusSchema>;

/** What the player wrote: a report needs a few words, or a screenshot to speak for it. */
export const GameReportTextSchema = z.string().max(4000, "The report is longer than 4000 characters");

/** The game's own account of where the player was; kept as the game sent it, within a size. */
export const MAX_REPORT_CONTEXT_BYTES = 512 * 1024;
export const GameReportContextSchema = z.record(z.string(), z.unknown());

export const GameReportUpdateSchema = z
    .object({
        status: GameReportStatusSchema.optional(),
        note: z.string().max(4000, "The note is longer than 4000 characters").optional(),
    })
    .strict();
export type GameReportUpdate = z.infer<typeof GameReportUpdateSchema>;
