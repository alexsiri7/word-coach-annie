import { UNEXPECTED_ERROR_REASON, UserFacingError } from "@/lib/controllers/errors";
import { logger } from "@/lib/logger";

/**
 * Runs a batch of up to 50 items sequentially, continuing past per-item failures.
 * Only UserFacingError messages reach the caller; any other error is logged on the
 * server and replaced by UNEXPECTED_ERROR_REASON.
 */
export async function runBatch<T, R, E extends Record<string, unknown>>(
    operation: string,
    items: T[],
    emptyLabel: string,
    maxLabel: string,
    fn: (item: T, index: number) => Promise<R>,
    describeError: (item: T, index: number) => E,
): Promise<{
    results: (R & { index: number; success: true })[];
    errors: (E & { index: number; success: false; error: string })[];
}> {
    if (items.length === 0) throw new UserFacingError(`${emptyLabel} array must not be empty`);
    if (items.length > 50) throw new UserFacingError(`Maximum 50 ${maxLabel} per batch`);
    const results: (R & { index: number; success: true })[] = [];
    const errors: (E & { index: number; success: false; error: string })[] = [];
    for (let i = 0; i < items.length; i++) {
        try {
            results.push({ index: i, success: true, ...(await fn(items[i], i)) });
        } catch (e) {
            let error: string;
            if (e instanceof UserFacingError) {
                error = e.message;
            } else {
                logger.error(`${operation}: item ${i} failed`, e);
                error = UNEXPECTED_ERROR_REASON;
            }
            errors.push({ index: i, success: false, ...describeError(items[i], i), error });
        }
    }
    return { results, errors };
}
