import { DISMISSED_KEY } from "@/components/setup-wizard";
import { ACT_FILTER_KEY_PREFIX, SENTRY_REPLAY_CONSENT_KEY } from "@/lib/constants";
import { logger } from "@/lib/logger";
import { clearOfflineData, getPendingOps } from "./idb";
import { replayPendingOps } from "./sync-queue";

// The user whose data the offline cache holds.
export const OFFLINE_CACHE_OWNER_KEY = "offline-cache-owner";

// A claim whose clearing failed: who claimed and when. The retry keeps the
// pendingOps that user queued since, which would otherwise be cleared with the
// previous owner's.
const FAILED_CLAIM_KEY = "offline-cache-failed-claim";

interface FailedClaim {
    userId: string;
    claimedAt: number;
}

// The next-themes `theme` key is a device preference and stays.
const APP_LOCAL_STORAGE_KEYS = [
    SENTRY_REPLAY_CONSENT_KEY,
    DISMISSED_KEY,
    OFFLINE_CACHE_OWNER_KEY,
    FAILED_CLAIM_KEY,
];

// The precache holds only build assets and the /offline fallback; deleting it
// breaks offline fallback until the service worker reinstalls.
const KEPT_CACHE_PREFIX = "workbox-precache";

/**
 * Remove this user's data from the browser: the offline IndexedDB stores
 * (including unsynced pendingOps), app-owned localStorage keys (including the
 * offline-cache owner) and the service-worker runtime caches. Each step runs
 * even if an earlier one fails; failures are reported to Sentry because they
 * leave the previous user's data readable on this device. Resolves to whether
 * every step succeeded. With keepOpsSince, pendingOps queued at or after that
 * time stay.
 */
export async function clearClientData(keepOpsSince?: number): Promise<boolean> {
    let cleared = true;

    try {
        await clearOfflineData(keepOpsSince);
    } catch (err) {
        cleared = false;
        logger.error("[logout] Failed to clear offline data", err);
    }

    try {
        for (const key of APP_LOCAL_STORAGE_KEYS) localStorage.removeItem(key);
        // Each game project's picked act (act-filter.tsx).
        const actFilters = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key) => key?.startsWith(ACT_FILTER_KEY_PREFIX));
        for (const key of actFilters) if (key) localStorage.removeItem(key);
    } catch (err) {
        cleared = false;
        logger.error("[logout] Failed to clear localStorage", err);
    }

    try {
        if (typeof caches !== "undefined") {
            const names = (await caches.keys()).filter((name) => !name.startsWith(KEPT_CACHE_PREFIX));
            await Promise.all(names.map((name) => caches.delete(name)));
        }
    } catch (err) {
        cleared = false;
        logger.error("[logout] Failed to clear service-worker caches", err);
    }

    return cleared;
}

let pendingClaim: { userId: string; claimed: Promise<boolean> } | null = null;

/**
 * Tie this browser's client data to the signed-in user. A different user's
 * leftovers (their session ended without a sign-out) are cleared first. With
 * no owner recorded the current data is adopted: its owner can't be known,
 * and clearing would drop unsynced edits on every device after deploy.
 * Resolves to whether the cache now belongs to userId; when clearing fails the
 * previous owner stays recorded, so the next claim retries it — keeping what
 * userId queued offline in the meantime.
 */
export function claimOfflineCache(userId: string): Promise<boolean> {
    if (pendingClaim?.userId !== userId) {
        const claim = { userId, claimed: takeOwnership(userId) };
        pendingClaim = claim;
        void claim.claimed.finally(() => {
            if (pendingClaim === claim) pendingClaim = null;
        });
    }
    return pendingClaim.claimed;
}

async function takeOwnership(userId: string): Promise<boolean> {
    try {
        const owner = localStorage.getItem(OFFLINE_CACHE_OWNER_KEY);
        if (owner !== null && owner !== userId) {
            const failedAt = failedClaimTime(userId);
            const claimedAt = failedAt ?? Date.now();
            if (!(await clearClientData(failedAt))) {
                localStorage.setItem(OFFLINE_CACHE_OWNER_KEY, owner);
                const failed: FailedClaim = { userId, claimedAt };
                localStorage.setItem(FAILED_CLAIM_KEY, JSON.stringify(failed));
                return false;
            }
        }
        localStorage.setItem(OFFLINE_CACHE_OWNER_KEY, userId);
        // Ops queued from here on are userId's, so a later retry of the failed
        // claim must not keep them.
        localStorage.removeItem(FAILED_CLAIM_KEY);
        return true;
    } catch (err) {
        logger.error("[offline] Failed to claim offline cache", err);
        return false;
    }
}

/** When userId's earlier claim failed to clear, the time it was made. */
function failedClaimTime(userId: string): number | undefined {
    const failed = localStorage.getItem(FAILED_CLAIM_KEY);
    if (failed === null) return undefined;
    const claim = JSON.parse(failed) as FailedClaim;
    return claim.userId === userId ? claim.claimedAt : undefined;
}

/**
 * Flush the offline queue when online, then count what is still queued
 * (pending, conflict or finally-failed) and would be lost by clearClientData.
 * Returns null when the queue cannot be read, so callers can't mistake an
 * unreadable queue for an empty one.
 */
export async function countUnsyncedOps(): Promise<number | null> {
    try {
        if (navigator.onLine) await replayPendingOps();
        return (await getPendingOps()).length;
    } catch {
        return null;
    }
}

/** An unreadable queue (null) counts as unsynced work: the user must be warned. */
export function hasUnsyncedWork(count: number | null): boolean {
    return count === null || count > 0;
}
