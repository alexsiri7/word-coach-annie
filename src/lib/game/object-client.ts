/** Saves one game object over HTTP, and says what became of it. */
import { errorMessage } from "@/lib/response-error";
import { apiPath } from "@/lib/api-path";
import { savedObject } from "./object-version";

export type GameObjectDoc = { id: string };

export type PutResult =
    | { status: "saved"; object?: GameObjectDoc }
    /** Made from an older copy than the stored one, which is `object`. */
    | { status: "stale"; reason: string | null; object?: GameObjectDoc }
    | { status: "rate-limited"; retryAfterMs: number; reason: string }
    | { status: "failed"; reason: string };

export interface PutOptions {
    /** The version the object was edited from; without one, the save overwrites whatever is stored. */
    base?: string;
    /** Whether the save outlives the page. Browsers refuse large keepalive bodies: "small" asks only for those that fit. */
    keepalive?: "always" | "small";
}

const KEEPALIVE_LIMIT = 60_000;

export const objectUrl = (projectId: string, kind: string, id: string) =>
    apiPath`/api/projects/${projectId}/game/objects/${kind}/${id}`;

/** The header that has the server refuse a change made from an older copy than the stored one. */
export const ifMatch = (base?: string): Record<string, string> => (base ? { "If-Match": `"${base}"` } : {});

/** Never rejects: a server that can't be reached is a `failed` save. */
export async function putObject(projectId: string, kind: string, object: GameObjectDoc, { base, keepalive }: PutOptions = {}): Promise<PutResult> {
    const body = JSON.stringify(object);
    const res = await fetch(objectUrl(projectId, kind, object.id), {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...ifMatch(base) },
        body,
        keepalive: keepalive === "always" || (keepalive === "small" && body.length < KEEPALIVE_LIMIT),
    }).catch(() => null);
    if (!res) return { status: "failed", reason: "could not reach the server" };
    if (res.ok) return { status: "saved", object: (await savedObject(res)) as GameObjectDoc | undefined };
    if (res.status === 409 && base) {
        const answer = (await res.json().catch(() => null)) as { error?: string; object?: GameObjectDoc } | null;
        return { status: "stale", reason: answer?.error ?? null, object: answer?.object };
    }
    const reason = await errorMessage(res, `the server answered ${res.status}`);
    if (res.status === 429) {
        const seconds = Number(res.headers.get("Retry-After") ?? undefined);
        return { status: "rate-limited", retryAfterMs: (Number.isFinite(seconds) ? seconds : 1) * 1000, reason };
    }
    return { status: "failed", reason };
}
