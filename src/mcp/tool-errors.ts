import { UserFacingError } from "@/lib/controllers/errors";
import { StaleWriteError } from "@/mcp/content-hash";
import { StorageNotConfiguredError } from "@/lib/storage/object-storage";
import { logger } from "@/lib/logger";

export type McpResult = { content: [{ type: "text"; text: string }]; isError?: true };

export const UNEXPECTED_ERROR_REASON = "an unexpected error occurred";

/**
 * Tool error result for an MCP client. Only a UserFacingError's message is
 * shown; anything else (Prisma, crypto, upstream API text) stays in the server
 * log behind a generic reason.
 */
export function toolError(errorPrefix: string, e: unknown): McpResult {
    const reason = e instanceof UserFacingError ? e.message : UNEXPECTED_ERROR_REASON;
    return { content: [{ type: "text", text: `${errorPrefix}: ${reason}` }], isError: true };
}

/**
 * Server log for a caught tool error. A UserFacingError the caller caused is
 * expected, so it warns; anything else, and missing storage configuration
 * (an operator fault every call will hit), goes to logger.error and Sentry.
 */
export function logToolError(logLabel: string, e: unknown): void {
    if (e instanceof StaleWriteError) {
        logger.warn(`${logLabel}: stale write rejected`, e);
    } else if (e instanceof UserFacingError && !(e instanceof StorageNotConfiguredError)) {
        logger.warn(`${logLabel}: rejected`, e);
    } else {
        logger.error(`${logLabel}: failed`, e);
    }
}

/** Shared try-catch wrapper for tool handlers that return JSON results. */
export async function mcpRun(
    logLabel: string,
    errorPrefix: string,
    fn: () => Promise<unknown>
): Promise<McpResult> {
    try {
        const result = await fn();
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
    } catch (e) {
        logToolError(logLabel, e);
        return toolError(errorPrefix, e);
    }
}
