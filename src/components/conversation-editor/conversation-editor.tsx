"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import { conversationProblems, nextSlots, setSlot } from "@/lib/game/dialogue";
import { idProblem, nodeIdClash, type Character, type Conversation, type DialogueNode, type GameSettings, type Room } from "@/schemas/game-objects";
import { ConversationCanvas, TYPE_LABELS } from "./conversation-canvas";
import { NodePanel } from "./node-panel";
import { PlayInGameButton, type PreparePlay } from "@/components/game-editor/play-in-game";
import { useGameRefs } from "@/components/game-editor/use-game-refs";
import { editorHref } from "@/lib/game/editor-href";
import { apiPath } from "@/lib/api-path";
import { NameLink } from "@/components/game-editor/editor-link";
import { PreviewPanel } from "./preview-panel";
import { PlaySelect } from "@/components/game-editor/rule-editor";
import { deleteNode, freshId, layoutConversation, newNode, placeNew, renameNode, type NodeType, type Position } from "./graph";

const AUTOSAVE_MS = 800;
// Browsers refuse a keepalive request whose body is over 64 KiB.
const KEEPALIVE_MAX_BYTES = 64 * 1024;
// A rate-limited save is sent again on its own: a structural edit may be the last one before the author leaves.
const RATE_LIMIT_RETRIES = 3;
const NODE_TYPES = Object.keys(TYPE_LABELS) as NodeType[];

type SaveState = "saved" | "unsaved" | "saving" | "retrying";
const SAVE_LABELS: Record<SaveState, string> = {
    saved: "Saved",
    unsaved: "Unsaved changes",
    saving: "Saving…",
    retrying: "Rate limited, saving again shortly…",
};

/**
 * Why the last save failed. A refusal (any 4xx but a rate limit: invalid content, an expired session,
 * no access, a deleted project) recurs on every later save until something outside the next edit changes.
 */
interface SaveFailure {
    reason: string;
    refused: boolean;
}

async function saveFailure(res: Response | null): Promise<SaveFailure> {
    if (!res) return { reason: "could not reach the server", refused: false };
    return { reason: await errorMessage(res, `the server answered ${res.status}`), refused: res.status < 500 && res.status !== 429 };
}

/** How long a 429 asks the client to wait, in milliseconds; a second when it does not say. */
function retryAfterMs(res: Response): number {
    const seconds = Number(res.headers.get("Retry-After") ?? undefined);
    return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 1) * 1000;
}

type Load = { state: "loading" } | { state: "failed"; message: string } | { state: "missing" } | { state: "loaded" };

interface ConversationEditorProps {
    projectId: string;
    conversationId: string;
    /** Told whether a save has failed that no later save has made good, so leaving the page would lose edits. */
    onFailedSaveChange?: (failed: boolean) => void;
}

async function listOf<T>(projectId: string, kind: string): Promise<T[]> {
    const res = await fetch(apiPath`/api/projects/${projectId}/game/objects?kind=${kind}`);
    if (!res.ok) throw new Error(await errorMessage(res, `Could not load the game's ${kind}s`));
    return ((await res.json()) as { objects: T[] }).objects;
}

const linksOf = (node: DialogueNode) => JSON.stringify(nextSlots(node).map(({ key, next }) => [key, next]));
const sameLinks = (a: DialogueNode, b: DialogueNode) => linksOf(a) === linksOf(b);

/**
 * A conversation's graph beside the selected node's fields, or beside a preview that plays it.
 * Changes to the graph's links save at once and other edits shortly after; a failed save stays on show
 * until the next one succeeds, and one that fails after the editor is closed is reported in a toast.
 */
export function ConversationEditor({ projectId, conversationId, onFailedSaveChange }: ConversationEditorProps) {
    const [load, setLoad] = useState<Load>({ state: "loading" });
    const [conversation, setConversation] = useState<Conversation | null>(null);
    const [characters, setCharacters] = useState<Character[]>([]);
    const { refs } = useGameRefs(projectId);
    const [protagonist, setProtagonist] = useState<string | undefined>(undefined);
    const [positions, setPositions] = useState<Map<string, Position>>(new Map());
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [previewing, setPreviewing] = useState(false);
    const [saveState, setSaveState] = useState<SaveState>("saved");
    const [saveError, setSaveError] = useState<SaveFailure | null>(null);
    const problemsId = useId();
    const { toast } = useToast();

    // What the server holds, the last conversation handed to save(), and the last one whose PUT was sent.
    const saved = useRef<Conversation | null>(null);
    const queued = useRef<Conversation | null>(null);
    const sent = useRef<Conversation | null>(null);
    const latest = useRef<Conversation | null>(null);
    const saving = useRef<Promise<void>>(Promise.resolve());
    const autosave = useRef<ReturnType<typeof setTimeout>>(undefined);
    const closed = useRef(false);

    useEffect(() => {
        let cancelled = false;
        Promise.all([
            listOf<Conversation>(projectId, "conversation"),
            listOf<Character>(projectId, "character"),
            listOf<GameSettings>(projectId, "game"),
        ]).then(
            ([conversations, characterList, games]) => {
                if (cancelled) return;
                const found = conversations.find((c) => c.id === conversationId);
                setCharacters(characterList);
                setProtagonist(games[0]?.protagonist.name);
                if (!found) return setLoad({ state: "missing" });
                saved.current = found;
                queued.current = found;
                sent.current = found;
                latest.current = found;
                setConversation(found);
                setPositions(layoutConversation(found));
                setLoad({ state: "loaded" });
            },
            (error: Error) => {
                if (!cancelled) setLoad({ state: "failed", message: error.message });
            },
        );
        return () => {
            cancelled = true;
        };
    }, [projectId, conversationId]);

    const put = useCallback((doc: Conversation, keepalive: boolean) => {
        const body = JSON.stringify(doc);
        return fetch(apiPath`/api/projects/${projectId}/game/objects/conversation/${doc.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: keepalive && new Blob([body]).size < KEEPALIVE_MAX_BYTES,
        });
    }, [projectId]);

    const failed = useCallback(async (doc: Conversation, res: Response | null) => {
        if (queued.current === doc) queued.current = saved.current;
        const failure = await saveFailure(res);
        // Stays until dismissed: it is the only record that these edits were lost.
        if (closed.current) toast(`Your last edits to conversation "${doc.id}" were not saved: ${failure.reason}.`, "error", 0);
        else setSaveError(failure);
    }, [toast]);

    // One save at a time, in order, so an older conversation never lands after a newer one.
    const save = useCallback((doc: Conversation) => {
        clearTimeout(autosave.current);
        queued.current = doc;
        saving.current = saving.current.then(async () => {
            setSaveState("saving");
            sent.current = doc;
            // keepalive lets a save already sent finish when the author leaves the page.
            let res = await put(doc, true).catch(() => null);
            for (let retry = 0; res?.status === 429 && retry < RATE_LIMIT_RETRIES; retry++) {
                const wait = retryAfterMs(res);
                setSaveState("retrying");
                await new Promise((resolve) => setTimeout(resolve, wait));
                // A later save sends the whole conversation, this edit included.
                if (queued.current !== doc) return;
                res = await put(doc, true).catch(() => null);
            }
            if (res?.ok) {
                saved.current = doc;
                setSaveError(null);
                setSaveState(latest.current === doc ? "saved" : "unsaved");
            } else {
                await failed(doc, res);
                setSaveState("unsaved");
            }
        });
    }, [put, failed]);

    /**
     * Before a play: the conversation as it stands saved, then a new game in the room where its
     * character stands (a hotspot's entity), else the game's first room, with it open.
     */
    const preparePlay = useCallback<PreparePlay>(async () => {
        const doc = latest.current;
        if (!doc) return { problem: "the conversation has not loaded" };
        if (doc !== saved.current) {
            save(doc);
            await saving.current;
            if (saved.current !== doc) return { problem: "the conversation is not saved yet" };
        }
        const read = async <T,>(kind: string): Promise<T[]> => {
            const res = await fetch(apiPath`/api/projects/${projectId}/game/objects?kind=${kind}`);
            if (!res.ok) throw new Error(await errorMessage(res, `could not load the game's ${kind}s`));
            return ((await res.json()) as { objects: T[] }).objects;
        };
        const rooms = await read<Room>("room");
        const home = rooms.find((r) => r.hotspots.some((h) => "entity" in h.target && h.target.entity === doc.character));
        const room = home?.id ?? (await read<GameSettings>("game"))[0]?.start.room;
        if (!room) return { problem: "the game has no room to start in" };
        return { start: { room, talk: doc.character } };
    }, [projectId, save]);

    useEffect(() => {
        if (!conversation || conversation === queued.current) return;
        setSaveState("unsaved");
        autosave.current = setTimeout(() => save(conversation), AUTOSAVE_MS);
        return () => clearTimeout(autosave.current);
    }, [conversation, save]);

    // Leaving mid-debounce must not lose the last change. A save chained after one in flight
    // would not run once the page is gone, so the page's last change is sent directly.
    useEffect(() => {
        const flush = () => {
            const doc = latest.current;
            if (doc && doc !== sent.current) {
                queued.current = doc;
                sent.current = doc;
                put(doc, true).then(
                    (res) => (res.ok ? undefined : failed(doc, res)),
                    () => failed(doc, null),
                );
            }
        };
        closed.current = false;
        window.addEventListener("pagehide", flush);
        return () => {
            window.removeEventListener("pagehide", flush);
            closed.current = true;
            flush();
        };
    }, [put, failed]);

    // A failed save's edits are only sent again with the next edit, so leaving before then would lose them.
    const failing = saveError !== null;
    useEffect(() => {
        onFailedSaveChange?.(failing);
    }, [failing, onFailedSaveChange]);

    // A rate-limited save waiting to be sent again outlives navigating within the app, but not unloading the page.
    const unloadWouldLose = failing || saveState === "retrying";
    useEffect(() => {
        if (!unloadWouldLose) return;
        const warn = (e: BeforeUnloadEvent) => e.preventDefault();
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [unloadWouldLose]);

    /** A change to where nodes lead is saved at once; anything else, typing included, waits for the debounce. */
    const edit = useCallback((change: (doc: Conversation) => Conversation, now: boolean) => {
        const current = latest.current;
        if (!current) return;
        const next = change(current);
        latest.current = next;
        setConversation(next);
        if (now) save(next);
    }, [save]);

    const replaceNode = (id: string, node: DialogueNode) => {
        const before = latest.current?.nodes.find((n) => n.id === id);
        edit((doc) => ({ ...doc, nodes: doc.nodes.map((n) => (n.id === id ? node : n)) }), !before || !sameLinks(before, node));
    };

    const addNode = (type: NodeType) => {
        const current = latest.current;
        if (!current) return;
        const node = newNode(type, freshId(type, current.nodes.map((n) => n.id)), current.character);
        setPositions((p) => new Map(p).set(node.id, placeNew(p, selectedId ? p.get(selectedId) : undefined)));
        edit((doc) => ({ ...doc, nodes: [...doc.nodes, node] }), true);
        setSelectedId(node.id);
        setPreviewing(false);
    };

    const rename = (from: string, to: string): string | null => {
        const current = latest.current;
        if (!current) return null;
        const problem = idProblem(to) ?? nodeIdClash(to, current.nodes.map((n) => n.id));
        if (problem) return problem;
        setPositions((p) => {
            const moved = new Map(p);
            const at = moved.get(from);
            moved.delete(from);
            if (at) moved.set(to, at);
            return moved;
        });
        edit((doc) => renameNode(doc, from, to), true);
        setSelectedId(to);
        return null;
    };

    const removeNode = (id: string) => {
        edit((doc) => deleteNode(doc, id), true);
        setPositions((p) => {
            const rest = new Map(p);
            rest.delete(id);
            return rest;
        });
        setSelectedId(null);
    };

    const connect = (nodeId: string, slotKey: string, targetId: string) => {
        edit((doc) => ({ ...doc, nodes: doc.nodes.map((n) => (n.id === nodeId ? setSlot(n, slotKey, targetId) : n)) }), true);
    };

    const problems = useMemo(() => (conversation ? conversationProblems(conversation) : []), [conversation]);
    const problemsByNode = useMemo(() => {
        const byNode = new Map<string, string[]>();
        for (const p of problems) if (p.nodeId !== null) byNode.set(p.nodeId, [...(byNode.get(p.nodeId) ?? []), p.message]);
        return byNode;
    }, [problems]);
    const characterNames = useMemo(() => new Map(characters.map((c) => [c.id, c.name])), [characters]);

    if (load.state === "loading") {
        return (
            <div className="flex items-center justify-center h-full text-text-muted">
                <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
        );
    }
    if (load.state !== "loaded" || !conversation) {
        return (
            <div className="flex flex-col items-center justify-center gap-3 h-full p-8 text-center text-sm text-text-muted">
                <p>{load.state === "failed" ? load.message : `There is no conversation "${conversationId}" in this game.`}</p>
                <Link href={editorHref(projectId, { kind: "conversation" })} className="text-accent underline">Back to conversations</Link>
            </div>
        );
    }

    const nodeIds = conversation.nodes.map((n) => n.id);
    const problemsIdOf = (nodeId: string) => `${problemsId}-${nodeIds.indexOf(nodeId)}`;
    const selected = conversation.nodes.find((n) => n.id === selectedId) ?? null;

    return (
        <div className="flex flex-col h-full min-h-0">
            <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-border" role="toolbar" aria-label="Conversation tools">
                {NODE_TYPES.map((type) => (
                    <Button key={type} variant="outline" size="sm" className="h-8 px-2" onClick={() => addNode(type)} aria-label={`Add ${type}`}>
                        + {TYPE_LABELS[type]}
                    </Button>
                ))}
                <span className="mx-1 h-5 w-px bg-border" aria-hidden />
                <Button
                    variant={previewing ? "default" : "outline"}
                    size="sm"
                    className="h-8 gap-1 px-2"
                    onClick={() => setPreviewing((p) => !p)}
                    aria-pressed={previewing}
                >
                    <Play className="h-3.5 w-3.5" />
                    Preview
                </Button>
                <PlayInGameButton projectId={projectId} label="Play in the game" prepare={preparePlay} hint="Opens the game in the character's room with this conversation, as saved." />
                <span className="text-xs text-text-muted">
                    Character:{" "}
                    <NameLink target={{ kind: "character", id: conversation.character }} className="text-text-primary">
                        {characterNames.get(conversation.character) ?? conversation.character}
                    </NameLink>
                </span>
                <label className="inline-flex items-center gap-1 text-xs text-text-muted">
                    Plays
                    <PlaySelect
                        label="Plays"
                        value={conversation.play}
                        none="in the panel (default)"
                        onChange={(play) =>
                            edit((doc) => {
                                const { play: _old, ...rest } = doc;
                                return play === undefined || play === "chat" ? rest : { ...rest, play };
                            }, true)
                        }
                    />
                </label>
                <label className="inline-flex items-center gap-1 text-xs text-text-muted" title="Heads the panel instead of the speakers' names, when several characters talk in it">
                    Called
                    <Input
                        className="h-7 w-40 text-xs"
                        maxLength={80}
                        placeholder="the speakers' names"
                        value={conversation.title ?? ""}
                        onChange={(e) => {
                            const title = e.target.value;
                            edit((doc) => {
                                const { title: _old, ...rest } = doc;
                                return title.trim() ? { ...rest, title } : rest;
                            }, false);
                        }}
                    />
                </label>
                <span className={cn("ml-auto text-xs", saveError ? "text-danger" : "text-text-muted")} role="status" aria-live="polite">
                    {saveError
                        ? `Not saved: ${saveError.reason}. ${saveError.refused ? "Edits will not save until this is fixed." : "Your next edit will try again."}`
                        : SAVE_LABELS[saveState]}
                </span>
            </div>

            <ul className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-1.5 border-b border-border text-xs" aria-label="Problems">
                {problems.length === 0 && <li className="text-text-muted">No problems</li>}
                {problems.some((p) => p.nodeId === null) && (
                    <li className="text-danger">Entry: {problems.filter((p) => p.nodeId === null).map((p) => p.message).join("; ")}</li>
                )}
                {[...problemsByNode].map(([nodeId, messages]) => (
                    <li key={nodeId} id={problemsIdOf(nodeId)}>
                        <button type="button" className="text-danger hover:underline text-left" onClick={() => setSelectedId(nodeId)}>
                            {nodeId}: {messages.join("; ")}
                        </button>
                    </li>
                ))}
            </ul>

            <div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden flex flex-col md:flex-row">
                <div className="h-[50vh] flex-shrink-0 overflow-auto bg-surface-sunken md:h-auto md:flex-1 md:min-h-0">
                    <ConversationCanvas
                        conversation={conversation}
                        positions={positions}
                        selectedId={selectedId}
                        problemsByNode={problemsByNode}
                        problemsIdOf={problemsIdOf}
                        onSelect={(id) => {
                            setSelectedId(id);
                            if (id) setPreviewing(false);
                        }}
                        onMove={(id, position) => setPositions((p) => new Map(p).set(id, position))}
                        onConnect={connect}
                    />
                </div>
                <aside className="md:w-96 md:flex-shrink-0 md:overflow-y-auto border-t md:border-t-0 md:border-l border-border p-4">
                    {previewing ? (
                        <PreviewPanel conversation={conversation} protagonist={protagonist} characterNames={characterNames} />
                    ) : selected ? (
                        <NodePanel
                            key={selected.id}
                            node={selected}
                            nodeIds={nodeIds}
                            characterIds={characters.map((c) => c.id)}
                            refs={refs}
                            isEntry={selected.id === conversation.entry}
                            problems={problemsByNode.get(selected.id) ?? []}
                            onChange={(node) => replaceNode(selected.id, node)}
                            onRename={(to) => rename(selected.id, to)}
                            onSetEntry={() => edit((doc) => ({ ...doc, entry: selected.id }), true)}
                            onDelete={() => removeNode(selected.id)}
                        />
                    ) : (
                        <p className="text-xs text-text-muted">
                            Select a node to edit it, or add one from the toolbar. Drag a node to move it; drag from a dot under a node to the node it leads to.
                        </p>
                    )}
                </aside>
            </div>
        </div>
    );
}
