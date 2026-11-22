// Shared by the page (sync-queue.ts) and the service worker (src/worker/index.ts).
// The worker bundle is compiled separately: import only import-free modules,
// by relative path.

import { RATE_LIMITS } from "../rate-limit-config";

export const MAX_REPLAY_RETRIES = 3;
export const REPLAY_LOCK_NAME = "annie-replay";

/** An op that replay no longer attempts; only the user can retry or discard it. */
export function isFinallyFailed(op: { status: string; retries?: number }): boolean {
  return op.status !== "conflict" && (op.retries ?? 0) >= MAX_REPLAY_RETRIES;
}

/**
 * Runs `fn` while holding an origin-wide Web Lock shared by every tab and the
 * service worker, so only one context replays the queue at a time. Callers
 * must read the op list inside `fn`: a context that waited then sees the
 * previous owner's results instead of re-sending the same ops.
 *
 * Without Web Locks support (Safari < 15.4) `fn` runs unguarded.
 */
export async function withReplayLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return fn();
  return locks.request(REPLAY_LOCK_NAME, () => fn());
}

/**
 * Returns a function that refreshes the session at most once per replay run
 * (or, for live autosave, per streakRefresher window).
 * /api/auth/refresh is rate-limited per IP and rotates the refresh token, so
 * refreshing once per failing op would trip the limit or revoke itself.
 */
export function createSessionRefresher(): () => Promise<boolean> {
  let pending: Promise<boolean> | null = null;
  return () => {
    pending ??= fetch("/api/auth/refresh", { method: "POST" }).then(
      (res) => res.ok,
      () => false
    );
    return pending;
  };
}

/**
 * How long a streak of failing autosaves reuses one refresher: one auth
 * rate-limit window, so a refresh that failed for a transient reason
 * (429, 5xx, network) is retried once the window has passed.
 */
export const STREAK_REFRESH_RETRY_MS = RATE_LIMITS.auth.windowMs;

export interface StreakRefresher {
  refresh: () => Promise<boolean>;
  startedAt: number;
}

/** The streak's current refresher, or a fresh one once it has expired. */
export function streakRefresher(current: StreakRefresher | null, now: number): StreakRefresher {
  if (current && now - current.startedAt < STREAK_REFRESH_RETRY_MS) return current;
  return { refresh: createSessionRefresher(), startedAt: now };
}

export interface ReplayableOp {
  url: string;
  method: string;
  body: string | null;
}

function sendOp(op: ReplayableOp): Promise<Response> {
  return fetch(op.url, {
    method: op.method,
    headers: { "Content-Type": "application/json" },
    body: op.body,
  });
}

/**
 * Calls `send`. On 401 it refreshes the session and re-sends once; if the
 * refresh fails or the re-send is also 401, the 401 is returned for the
 * caller's normal failure handling. Network errors propagate.
 */
export async function sendWithSessionRetry(
  send: () => Promise<Response>,
  refreshSession: () => Promise<boolean>
): Promise<Response> {
  const res = await send();
  if (res.status !== 401) return res;
  if (!(await refreshSession())) return res;
  return send();
}

/** Sends a queued op, refreshing the session and re-sending once on 401. */
export function replayFetch(
  op: ReplayableOp,
  refreshSession: () => Promise<boolean>
): Promise<Response> {
  return sendWithSessionRetry(() => sendOp(op), refreshSession);
}

/**
 * The server's content when `res` is a scene-content conflict, else null.
 * Only the content route tags its 409 with `conflict: true`; other 409s
 * (e.g. a serialization conflict) are transient and replay as failures.
 */
export async function readContentConflict(res: Response): Promise<string | null> {
  if (res.status !== 409) return null;
  const data: unknown = await res.json().catch(() => null);
  if (typeof data !== "object" || data === null) return null;
  const { conflict, content } = data as { conflict?: unknown; content?: unknown };
  return conflict === true && typeof content === "string" ? content : null;
}
