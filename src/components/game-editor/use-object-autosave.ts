import { useEffect, useState } from "react";
import { putObject, type GameObjectDoc, type PutOptions } from "@/lib/game/object-client";
import { createSaveQueue, type SaveEvent, type SavePolicy } from "@/lib/game/save-queue";

interface ObjectAutosaveOptions<S> {
    projectId: string;
    policy: SavePolicy;
    keepalive?: PutOptions["keepalive"];
    /** Whether an edit still waiting for a pause is saved or dropped when the editor closes. */
    onUnmount: "flush" | "drop";
    initial: S;
    /** What the editor shows of its saves, after each thing that happens to them. */
    reduce: (state: S, event: SaveEvent) => S;
    /** Shows the stored object in place of an edit made from an older copy. */
    onStale: (kind: string, stored: GameObjectDoc) => void;
}

/**
 * Saves a game editor's edits shortly after they are made (`save-queue.ts`), and holds what it shows
 * of them. The options are read once, on the first render, so `onStale` may use only state setters
 * and refs. The functions returned never change.
 */
export function useObjectAutosave<S>({ projectId, policy, keepalive, onUnmount, initial, reduce, onStale }: ObjectAutosaveOptions<S>) {
    const [save, setSave] = useState(initial);
    const [queue] = useState(() =>
        createSaveQueue({
            policy,
            put: (kind, object, base) => putObject(projectId, kind, object, { base, keepalive }),
            timer: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
            onEvent: (event) => setSave((state) => reduce(state, event)),
            onStale,
        }),
    );
    useEffect(() => () => {
        if (onUnmount === "flush") void queue.flush();
        else queue.cancel();
    }, [queue, onUnmount]);
    const { edit, flush, hold, forget, setBase, base } = queue;
    return { save, setSave, edit, flush, hold, forget, setBase, base };
}
