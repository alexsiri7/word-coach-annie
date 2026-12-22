import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

/** How long Annie waits on the fire endpoint; it answers once the session exists. */
const FIRE_TIMEOUT_MS = 10_000;

/** The run's text: which report to handle. The task's own prompt says what to do with it. */
export function reportTaskText(report: { id: string; projectId: string }): string {
    return `New dev-site report ${report.id} in Annie project ${report.projectId}.`;
}

/**
 * Starts the Claude Code scheduled task that fixes dev-site reports, so a new report is picked up
 * at once rather than at the task's next scheduled run (#2005). Off unless REPORT_TASK_FIRE_URL and
 * REPORT_TASK_FIRE_TOKEN are set. Never throws: the report is saved either way, and the task's
 * schedule is the backup.
 */
export async function fireReportTask(report: { id: string; projectId: string }): Promise<boolean> {
    const url = env.REPORT_TASK_FIRE_URL;
    const token = env.REPORT_TASK_FIRE_TOKEN;
    if (!url || !token) return false;
    try {
        const res = await fetch(url, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${token}`,
                "anthropic-version": "2023-06-01",
                "anthropic-beta": "experimental-cc-routine-2026-04-01",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ text: reportTaskText(report) }),
            signal: AbortSignal.timeout(FIRE_TIMEOUT_MS),
        });
        if (!res.ok) {
            logger.warn(`Report task not started for report ${report.id}: HTTP ${res.status}`);
            return false;
        }
        logger.info(`Report task started for report ${report.id}`);
        return true;
    } catch (error) {
        logger.warn(`Report task not started for report ${report.id}`, error);
        return false;
    }
}
