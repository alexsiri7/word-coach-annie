"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, DoorOpen, Gamepad2, Pause, Play, SkipForward, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import { screenplay, whenSummary, type CutsceneReaction, type ScreenplayStep } from "@/lib/game/cutscene";
import type { Bundle } from "@/lib/game/export";
import { playLink } from "@/lib/game/play";
import type { Character, GameSettings, Item, Room, Stat } from "@/schemas/game-objects";
import { ReactionList } from "./rule-editor";
import { useGameRefs } from "./use-game-refs";

const AUTOSAVE_MS = 800;
const STEP_MS = 1400;

type Owner = { kind: "room"; object: Room } | { kind: "character"; object: Character };
type PlayState = { state: "idle" } | { state: "opening" } | { state: "blocked"; url: string } | { state: "failed"; reason: string };
type SaveState = { state: "saved" } | { state: "unsaved" } | { state: "saving" } | { state: "failed"; reason: string };

const keyOf = (o: { kind: string; object: { id: string } }) => `${o.kind}:${o.object.id}`;

function reactionsOf(owner: Owner): CutsceneReaction[] {
    return (owner.kind === "room" ? owner.object.onStart : owner.object.onGoal) ?? [];
}

function withReactions(owner: Owner, reactions: CutsceneReaction[]): Owner {
    if (owner.kind === "room") {
        const { onStart: _old, ...rest } = owner.object;
        return { kind: "room", object: reactions.length ? { ...rest, onStart: reactions } : rest };
    }
    const { onGoal: _old, ...rest } = owner.object;
    return { kind: "character", object: reactions.length ? { ...rest, onGoal: reactions } : rest };
}

async function listOf<T>(projectId: string, kind: string): Promise<T[]> {
    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${kind}`);
    if (!res.ok) throw new Error(await errorMessage(res, `Could not load the game's ${kind}s`));
    return ((await res.json()) as { objects: T[] }).objects;
}

/** Plays one reaction's effects as a screenplay, a beat at a time. */
function ScreenplayPreview({ steps }: { steps: ScreenplayStep[] }) {
    const [shown, setShown] = useState(steps.length);
    const [playing, setPlaying] = useState(false);
    const [lastSteps, setLastSteps] = useState(steps);
    if (steps !== lastSteps) {
        setLastSteps(steps);
        setShown(steps.length);
        setPlaying(false);
    }
    useEffect(() => {
        if (!playing) return;
        if (shown >= steps.length) {
            setPlaying(false);
            return;
        }
        const t = window.setTimeout(() => setShown((n) => n + 1), STEP_MS);
        return () => window.clearTimeout(t);
    }, [playing, shown, steps.length]);
    return (
        <div className="space-y-2">
            <div className="flex items-center gap-1.5">
                <Button
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 text-xs"
                    onClick={() => {
                        if (playing) setPlaying(false);
                        else {
                            setShown(shown >= steps.length ? 1 : shown + 1);
                            setPlaying(true);
                        }
                    }}
                    disabled={steps.length === 0}
                >
                    {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    {playing ? "Pause" : "Play"}
                </Button>
                <Button size="sm" variant="ghost" className="h-7 gap-1 text-xs" onClick={() => setShown((n) => Math.min(steps.length, n + 1))} disabled={shown >= steps.length}>
                    <SkipForward className="h-3 w-3" /> Step
                </Button>
                <span className="ml-auto text-[11px] tabular-nums text-text-muted">{Math.min(shown, steps.length)} / {steps.length}</span>
            </div>
            <ol className="space-y-1.5 rounded-lg border border-border bg-surface p-3 font-serif text-sm" aria-label="Screenplay" aria-live="polite">
                {steps.length === 0 && <li className="text-text-muted italic">Nothing happens.</li>}
                {steps.slice(0, shown).map((step, i) =>
                    step.type === "line" ? (
                        <li key={i} className="pl-0">
                            <span className="block text-[11px] font-sans font-semibold uppercase tracking-wide text-accent">{step.speaker}</span>
                            <span className="block pl-3">{step.text || <em className="text-text-muted">(an empty line)</em>}</span>
                        </li>
                    ) : (
                        <li key={i} className="text-text-muted italic">{step.text}</li>
                    ),
                )}
            </ol>
        </div>
    );
}

/**
 * Every cutscene in a game: each room's opening (`onStart`) and each character's goal reaction
 * (`onGoal`), edited as reactions and played back as a screenplay. Edits save shortly after they are made.
 */
export function CutsceneEditor({ projectId }: { projectId: string }) {
    const { refs } = useGameRefs(projectId);
    const [owners, setOwners] = useState<Owner[] | null>(null);
    const [names, setNames] = useState<{ items: Item[]; stats: Stat[]; goals: Map<string, string>; protagonist: string }>({
        items: [], stats: [], goals: new Map(), protagonist: "The protagonist",
    });
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [save, setSave] = useState<SaveState>({ state: "saved" });
    const pending = useRef<Owner | null>(null);
    const timer = useRef<number | null>(null);
    const saving = useRef<Promise<boolean>>(Promise.resolve(true));
    const [play, setPlay] = useState<PlayState>({ state: "idle" });

    useEffect(() => {
        let live = true;
        Promise.all([
            listOf<Room>(projectId, "room"),
            listOf<Character>(projectId, "character"),
            listOf<Item>(projectId, "item").catch(() => []),
            listOf<Stat>(projectId, "stat").catch(() => []),
            listOf<{ id: string; goals: { id: string; name: string }[] }>(projectId, "act").catch(() => []),
            listOf<GameSettings>(projectId, "game").catch(() => []),
        ]).then(
            ([rooms, characters, items, stats, acts, game]) => {
                if (!live) return;
                const all: Owner[] = [
                    ...rooms.map((object): Owner => ({ kind: "room", object })),
                    ...characters.map((object): Owner => ({ kind: "character", object })),
                ];
                setOwners(all);
                setNames({
                    items, stats,
                    goals: new Map(acts.flatMap((a) => a.goals.map((g) => [g.id, g.name] as const))),
                    protagonist: game[0]?.protagonist.name ?? "The protagonist",
                });
                const first = all.find((o) => reactionsOf(o).length > 0) ?? all[0];
                setSelected((s) => s ?? (first ? keyOf(first) : null));
            },
            (error: Error) => live && setLoadError(error.message),
        );
        return () => {
            live = false;
        };
    }, [projectId]);

    const saveNow = useCallback(async (): Promise<boolean> => {
        const owner = pending.current;
        if (!owner) return true;
        pending.current = null;
        setSave({ state: "saving" });
        const res = await fetch(`/api/projects/${projectId}/game/objects/${owner.kind}/${encodeURIComponent(owner.object.id)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(owner.object),
        }).catch(() => null);
        if (pending.current) return res?.ok ?? false; // a newer edit is queued; its save reports.
        if (res?.ok) setSave({ state: "saved" });
        else setSave({ state: "failed", reason: res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server" });
        return res?.ok ?? false;
    }, [projectId]);

    /** Saves the pending edit, after any save already under way; true when it saved. */
    const flush = useCallback((): Promise<boolean> => {
        saving.current = saving.current.then(saveNow, saveNow);
        return saving.current;
    }, [saveNow]);

    /**
     * Plays a room's scene in the game from the draft as it stands: saves first, exports, and opens
     * the game on a link that carries the draft. The tab opens on the click, before the awaits,
     * so the browser doesn't block it as a popup.
     */
    const playInGame = async (room: string, cutscene: number) => {
        const tab = window.open("", "_blank");
        setPlay({ state: "opening" });
        const fail = (reason: string) => {
            tab?.close();
            setPlay({ state: "failed", reason });
        };
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        if (!(await flush())) return fail("the latest edit is not saved yet");
        const res = await fetch(`/api/projects/${projectId}/game/export`).catch(() => null);
        if (!res) return fail("could not reach the server");
        if (!res.ok) return fail(await errorMessage(res, `the export failed (${res.status})`));
        const url = await playLink((await res.json()) as Bundle, { room, cutscene });
        if (!tab) return setPlay({ state: "blocked", url });
        tab.opener = null;
        tab.location.href = url;
        setPlay({ state: "idle" });
    };

    useEffect(() => () => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        void flush();
    }, [flush]);

    const update = (owner: Owner, reactions: CutsceneReaction[]) => {
        const next = withReactions(owner, reactions);
        setOwners((list) => list?.map((o) => (keyOf(o) === keyOf(next) ? next : o)) ?? list);
        pending.current = next;
        setSave({ state: "unsaved" });
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    };

    const current = owners?.find((o) => keyOf(o) === selected) ?? null;
    const reactions = current ? reactionsOf(current) : [];
    const shownIndex = Math.min(previewIndex, Math.max(0, reactions.length - 1));

    const steps = useMemo(() => {
        const reaction = reactions[shownIndex];
        if (!reaction || !owners) return [];
        const name = (kind: "room" | "character", id: string) => {
            const o = owners.find((x) => x.kind === kind && x.object.id === id);
            if (!o) return id;
            return o.kind === "character" ? o.object.name : o.object.place.name || o.object.label || id;
        };
        return screenplay(reaction.effects, {
            protagonist: names.protagonist,
            character: (id) => name("character", id),
            room: (id) => name("room", id),
            item: (id) => names.items.find((i) => i.id === id)?.name ?? id,
            stat: (id) => names.stats.find((s) => s.id === id)?.name ?? id,
            goal: (id) => names.goals.get(id) ?? id,
            mover: (id) => {
                for (const o of owners) {
                    if (o.kind !== "room") continue;
                    const hotspot = o.object.hotspots.find((h) => h.id === id);
                    if (hotspot) return hotspot.name;
                }
                return id;
            },
        });
    }, [reactions, shownIndex, owners, names]);

    if (loadError) return <p className="p-4 text-sm text-danger">{loadError}</p>;
    if (!owners) {
        return (
            <div className="flex justify-center p-6 text-text-muted">
                <div className="h-6 w-6 border-2 border-accent border-t-transparent rounded-full animate-spin" />
            </div>
        );
    }

    const group = (kind: Owner["kind"], title: string, Icon: typeof DoorOpen) => (
        <section aria-label={title}>
            <h2 className="flex items-center gap-1.5 px-2 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-text-muted">
                <Icon className="h-3.5 w-3.5" /> {title}
            </h2>
            <ul>
                {owners.filter((o) => o.kind === kind).map((o) => {
                    const count = reactionsOf(o).length;
                    const label = o.kind === "room" ? o.object.place.name || o.object.id : o.object.name;
                    return (
                        <li key={keyOf(o)}>
                            <button
                                type="button"
                                onClick={() => {
                                    setSelected(keyOf(o));
                                    setPreviewIndex(0);
                                }}
                                aria-current={keyOf(o) === selected || undefined}
                                className={cn(
                                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-surface-hover",
                                    keyOf(o) === selected && "bg-accent/10 text-accent",
                                )}
                            >
                                <span className="truncate">{label}</span>
                                <span className={cn("ml-auto text-[11px] tabular-nums", count ? "text-text-secondary" : "text-text-muted")}>
                                    {count ? `${count} ${count === 1 ? "scene" : "scenes"}` : "none"}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
        </section>
    );

    const saveText = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…", failed: "Not saved" }[save.state];

    return (
        <div className="flex h-full flex-col md:flex-row overflow-hidden">
            <nav className="md:w-60 flex-shrink-0 overflow-y-auto border-b md:border-b-0 md:border-r border-border p-2 max-h-56 md:max-h-none" aria-label="Cutscenes">
                {group("room", "Room openings", DoorOpen)}
                {group("character", "Goal reactions", Trophy)}
            </nav>
            {current ? (
                <div className="flex-1 overflow-y-auto">
                    <div className="mx-auto grid max-w-5xl gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
                        <div className="space-y-3 min-w-0">
                            <div className="flex flex-wrap items-baseline gap-2">
                                <h2 className="text-base font-medium">
                                    {current.kind === "room" ? `Entering ${current.object.place.name || current.object.id}` : `${current.object.name} reaches the goal`}
                                </h2>
                                <span
                                    role={save.state === "failed" ? "alert" : "status"}
                                    className={cn("ml-auto text-xs", save.state === "failed" ? "text-danger" : "text-text-muted")}
                                >
                                    {saveText}{save.state === "failed" ? `: ${save.reason}` : ""}
                                </span>
                            </div>
                            <p className="text-xs text-text-muted">
                                {current.kind === "room"
                                    ? "Plays once, the first time the room is shown in a play. The first scene whose conditions hold runs."
                                    : "Plays when a conversation with this character reaches its goal. The first scene whose conditions hold runs."}
                            </p>
                            <ReactionList label="Scene" value={reactions} refs={refs} onChange={(next) => update(current, next)} />
                        </div>
                        <aside className="space-y-2 min-w-0" aria-label="Preview">
                            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text-muted">
                                <Clapperboard className="h-3.5 w-3.5" /> Preview
                            </h3>
                            {reactions.length > 1 && (
                                <select
                                    aria-label="Scene to preview"
                                    value={shownIndex}
                                    onChange={(e) => setPreviewIndex(Number(e.target.value))}
                                    className="h-8 w-full rounded-md border border-border bg-surface-raised px-2 text-xs"
                                >
                                    {reactions.map((r, i) => (
                                        <option key={i} value={i}>{`Scene ${i + 1}: when ${whenSummary(r.when)}`}</option>
                                    ))}
                                </select>
                            )}
                            <ScreenplayPreview steps={steps} />
                            {current.kind === "room" && reactions[shownIndex] && (
                                <div className="space-y-1">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        disabled={play.state === "opening"}
                                        onClick={() => void playInGame(current.object.id, shownIndex)}
                                        className="w-full"
                                    >
                                        <Gamepad2 className="mr-1.5 h-4 w-4" />
                                        {play.state === "opening" ? "Opening the game…" : `Play scene ${shownIndex + 1} in the game`}
                                    </Button>
                                    {play.state === "failed" && <p role="alert" className="whitespace-pre-line text-xs text-danger">Can&apos;t play: {play.reason}</p>}
                                    {play.state === "blocked" && (
                                        <p className="text-xs text-text-muted">
                                            The browser blocked the new tab. <a href={play.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">Open the game</a>
                                        </p>
                                    )}
                                </div>
                            )}
                        </aside>
                    </div>
                </div>
            ) : (
                <p className="p-4 text-sm text-text-muted">This game has no rooms or characters yet.</p>
            )}
        </div>
    );
}
