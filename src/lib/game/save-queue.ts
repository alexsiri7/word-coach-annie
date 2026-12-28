/**
 * How a game editor saves: edits wait for a pause, then go to the server in order, each with the
 * version it was made from. The HTTP call and the timer are passed in.
 */
import type { GameObjectDoc, PutResult } from "./object-client";
import { objectVersion } from "./object-version";

export const AUTOSAVE_MS = 800;

export interface Edit {
    kind: string;
    object: GameObjectDoc;
}

/** What each editor does differently. Everything else about saving is the same for all of them. */
export interface SavePolicy {
    /** Send the version an edit was made from, so a save from an older copy is refused. */
    versioned: boolean;
    /** Keep a failed edit pending, so the next edit or flush sends it again. */
    keepFailed: boolean;
    /** How many times a rate-limited (429) save is tried again, after the wait the server asks for. */
    rateLimitRetries: number;
    /** A new edit replaces whatever is pending, even an edit of another object. */
    newestOnly?: boolean;
    /** A save overtaken while it waited its turn is skipped. A newer edit is sent by its own save. */
    skipOvertaken?: boolean;
    /** Saves do not wait for the one in progress. */
    overlapping?: boolean;
    /** What a refusal without a reason says was changed elsewhere. */
    staleSubject?: string;
}

export type SaveEvent =
    | { type: "edited" }
    | { type: "held" }
    | { type: "saving" }
    /** `more`: an edit newer than what was saved is waiting. */
    | { type: "saved"; more: boolean }
    | { type: "stale"; reason: string }
    | { type: "failed"; kind: string; id: string; reason: string; more: boolean };

export interface FlushResult {
    /** This flush saved everything it sent (or had nothing to send). */
    saved: boolean;
    /** How many edits are still waiting to be saved. */
    pending: number;
    /** Why the last save failed; null once one succeeds. */
    error: string | null;
}

export interface SaveQueueOptions<Timer> {
    policy: SavePolicy;
    put: (kind: string, object: GameObjectDoc, base: string | undefined) => Promise<PutResult>;
    timer: { set: (fn: () => void, ms: number) => Timer; clear: (id: Timer) => void };
    onEvent: (event: SaveEvent) => void;
    /** Receives the stored object, to show in place of an edit refused as stale. */
    onStale: (kind: string, stored: GameObjectDoc) => void;
}

const keyOf = (kind: string, id: string) => `${kind}/${id}`;

export function createSaveQueue<Timer>({ policy, put, timer, onEvent, onStale }: SaveQueueOptions<Timer>) {
    const pending = new Map<string, Edit>();
    /** The version of each object as last loaded or saved. */
    const bases = new Map<string, string>();
    /** The stored object last shown in place of a refused edit: edits made before it was shown are dropped. */
    const adopted = new Map<string, GameObjectDoc>();
    let debounce: { id: Timer } | null = null;
    /** The newest edit is one that is not to be sent. */
    let held = false;
    let lastError: string | null = null;
    let turn: Promise<unknown> = Promise.resolve();

    const setBase = (kind: string, object: GameObjectDoc) => {
        bases.set(keyOf(kind, object.id), objectVersion(kind, object));
    };
    const stopDebounce = () => {
        if (debounce) timer.clear(debounce.id);
        debounce = null;
    };
    const result = (saved: boolean): FlushResult => ({ saved, pending: pending.size, error: lastError });

    /** Sends one edit, waiting out rate limits; null when a newer edit overtook it in a wait. */
    const send = async ({ kind, object }: Edit): Promise<PutResult | null> => {
        const key = keyOf(kind, object.id);
        const once = () => put(kind, object, policy.versioned ? bases.get(key) : undefined);
        let answer = await once();
        for (let retry = 0; answer.status === "rate-limited" && retry < policy.rateLimitRetries; retry++) {
            const { retryAfterMs } = answer;
            await new Promise<void>((done) => void timer.set(done, retryAfterMs));
            if (held || (pending.get(key)?.object ?? object) !== object) return null;
            answer = await once();
        }
        return answer;
    };

    /** Shows the stored object in place of an edit made from an older copy, and drops the edit. */
    const adoptStored = (kind: string, answer: Extract<PutResult, { status: "stale" }>) => {
        if (answer.object) {
            setBase(kind, answer.object);
            adopted.set(keyOf(kind, answer.object.id), answer.object);
            pending.delete(keyOf(kind, answer.object.id));
            held = false;
            onStale(kind, answer.object);
        }
        if (policy.newestOnly) pending.clear();
        lastError = `${answer.reason ?? `${policy.staleSubject ?? "It"} was changed elsewhere`}. The latest version is shown now: make your change again.`;
        onEvent({ type: "stale", reason: lastError });
    };

    /**
     * Makes sure the edit a flush was given goes out with it, even if an earlier save has sent it
     * already. False when it is no longer the newest: edited or held since, or dropped as stale.
     */
    const requeue = (also: Edit, adoptedThen: GameObjectDoc | undefined): boolean => {
        const key = keyOf(also.kind, also.object.id);
        const newer = (pending.get(key)?.object ?? also.object) !== also.object;
        if (held || newer || adopted.get(key) !== adoptedThen) return false;
        pending.set(key, also);
        return true;
    };

    /** Saves what is pending, stopping at the first failure: the rest of the batch is not sent, and leaves the queue. */
    const saveBatch = async (stillWanted: () => boolean): Promise<FlushResult> => {
        if (!stillWanted()) return result(false);
        const batch = [...pending.values()];
        pending.clear();
        if (batch.length === 0) return result(true);
        onEvent({ type: "saving" });
        for (const edit of batch) {
            const { kind, object } = edit;
            const answer = await send(edit);
            if (!answer) return result(false);
            if (answer.status === "saved") {
                if (answer.object) setBase(kind, answer.object);
                continue;
            }
            if (answer.status === "stale") {
                adoptStored(kind, answer);
                return result(false);
            }
            lastError = answer.reason;
            const more = pending.size > 0;
            const key = keyOf(kind, object.id);
            if (policy.keepFailed && !pending.has(key)) pending.set(key, edit);
            onEvent({ type: "failed", kind, id: object.id, reason: answer.reason, more });
            return result(false);
        }
        lastError = null;
        onEvent({ type: "saved", more: pending.size > 0 || held });
        return result(true);
    };

    /**
     * Saves every pending edit now, after any save in progress. `also` is the newest state of its
     * object, sent even if it has not changed.
     */
    const flush = (also?: Edit): Promise<FlushResult> => {
        stopDebounce();
        const asked = [...pending.values()];
        const adoptedThen = also && adopted.get(keyOf(also.kind, also.object.id));
        const unchanged = () => asked.every(({ kind, object }) => pending.get(keyOf(kind, object.id))?.object === object);
        const stillWanted = also ? () => requeue(also, adoptedThen) : () => !policy.skipOvertaken || unchanged();
        const run = () => saveBatch(stillWanted);
        const mine = policy.overlapping ? run() : turn.then(run, run);
        turn = mine;
        return mine;
    };

    return {
        flush,
        /** Records the version of an object as loaded or saved outside the queue. */
        setBase,
        base: (kind: string, id: string) => bases.get(keyOf(kind, id)),
        /** Queues an edit, saved once edits pause for `AUTOSAVE_MS`. */
        edit(kind: string, object: GameObjectDoc) {
            if (policy.newestOnly) pending.clear();
            pending.set(keyOf(kind, object.id), { kind, object });
            held = false;
            onEvent({ type: "edited" });
            stopDebounce();
            debounce = { id: timer.set(() => void flush(), AUTOSAVE_MS) };
        },
        /** The newest edit can't be saved as it stands: nothing is sent until the next `edit`. For an editor of one object. */
        hold() {
            stopDebounce();
            pending.clear();
            held = true;
            onEvent({ type: "held" });
        },
        /** Drops an object the editor deleted: its pending edit and its version. */
        forget(kind: string, id: string) {
            pending.delete(keyOf(kind, id));
            bases.delete(keyOf(kind, id));
        },
        /** Drops an edit still in its debounce; a save already asked for goes on. */
        cancel() {
            if (!debounce) return;
            stopDebounce();
            pending.clear();
            held = true; // A save waiting out a rate limit still has to know a newer edit overtook it.
        },
    };
}
