"use client";

import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Clapperboard, DoorOpen, MessagesSquare, Pause, Play, SkipForward, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ActFilter } from "@/components/game-editor/act-filter";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import { screenplay, whenSummary, type CutsceneReaction, type ScreenplayStep } from "@/lib/game/cutscene";
import { editorHref, showAddress } from "@/lib/game/editor-href";
import { goalTree } from "@/lib/game/goal-tree";
import { duplicateAt } from "@/lib/game/duplicate";
import { moverNames, type NamedRoom } from "@/lib/game/hotspot-names";
import type { Act, Character, GameSettings, Item, Stat } from "@/schemas/game-objects";
import { CharacterPages, useConversationsByCharacter } from "./character-pages";
import { EditorLinkContext, NameLink } from "./editor-link";
import { PlayInGameButton } from "./play-in-game";
import { ReactionList, conditionRefName, refName } from "./rule-editor";
import { useGameRefs } from "./use-game-refs";
import { objectVersion, savedObject } from "@/lib/game/object-version";

const AUTOSAVE_MS = 800;
const STEP_MS = 1400;

type Owner = { kind: "room"; object: NamedRoom } | { kind: "character"; object: Character };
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

/** A direction's text with the object it names linked to that object's editor. */
function DirectionText({ step }: { step: Extract<ScreenplayStep, { type: "direction" }> }) {
    const at = step.ref ? step.text.indexOf(step.ref.name) : -1;
    if (!step.ref || at < 0) return <>{step.text}</>;
    return (
        <>
            {step.text.slice(0, at)}
            <NameLink target={{ kind: step.ref.kind, id: step.ref.id }}>{step.ref.name}</NameLink>
            {step.text.slice(at + step.ref.name.length)}
        </>
    );
}

/** Plays one reaction's effects as a screenplay, a beat at a time; names open their editors. */
function ScreenplayPreview({ steps, conversations }: { steps: ScreenplayStep[]; conversations: Map<string, string[]> }) {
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
                            <span className="flex items-center gap-1 text-[11px] font-sans font-semibold uppercase tracking-wide text-accent">
                                <NameLink target={step.by ? { kind: "character", id: step.by } : null}>{step.speaker}</NameLink>
                                {step.by && conversations.get(step.by)?.[0] && (
                                    <SpeakerConversation id={conversations.get(step.by)![0]} speaker={step.speaker} />
                                )}
                            </span>
                            <span className="block pl-3">{step.text || <em className="text-text-muted">(an empty line)</em>}</span>
                        </li>
                    ) : (
                        <li key={i} className="text-text-muted italic"><DirectionText step={step} /></li>
                    ),
                )}
            </ol>
        </div>
    );
}

/** A speaker's conversation, as an icon beside their name. */
function SpeakerConversation({ id, speaker }: { id: string; speaker: string }): ReactNode {
    const projectId = useContext(EditorLinkContext);
    if (!projectId) return null;
    return (
        <Link href={editorHref(projectId, { kind: "conversation", id })} aria-label={`${speaker}'s conversation`} title={`${speaker}'s conversation`} className="text-text-muted hover:text-accent">
            <MessagesSquare className="h-3 w-3" aria-hidden />
        </Link>
    );
}

/**
 * Every cutscene in a game: each room's opening (`onStart`) and each character's goal reaction
 * (`onGoal`), edited as reactions and played back as a screenplay. Edits save shortly after they are made.
 * `owner` (`room:<id>` or `character:<id>`) and `scene` are the page's address (`editorHref`): the
 * editor opens on that cutscene, follows the address when it changes, and keeps it showing what is selected.
 */
export function CutsceneEditor({ projectId, owner: addressOwner = null, scene: addressScene = 0, actFilter }: { projectId: string; owner?: string | null; scene?: number; actFilter?: ActFilter }) {
    const { refs } = useGameRefs(projectId);
    const [owners, setOwners] = useState<Owner[] | null>(null);
    const [names, setNames] = useState<{ items: Item[]; stats: Stat[]; goals: Map<string, string>; protagonist: string }>({
        items: [], stats: [], goals: new Map(), protagonist: "The protagonist",
    });
    const [loadError, setLoadError] = useState<string | null>(null);
    const [selected, setSelected] = useState<string | null>(addressOwner);
    const [previewIndex, setPreviewIndex] = useState(addressScene);
    const [address, setAddress] = useState({ owner: addressOwner, scene: addressScene });
    if (address.owner !== addressOwner || address.scene !== addressScene) {
        setAddress({ owner: addressOwner, scene: addressScene });
        if (addressOwner) setSelected(addressOwner);
        setPreviewIndex(addressScene);
    }
    const conversations = useConversationsByCharacter(useContext(EditorLinkContext));
    const [save, setSave] = useState<SaveState>({ state: "saved" });
    const pending = useRef<Owner | null>(null);
    // The version of each room or character as last loaded or saved: sent with a save, so one made
    // from an older copy than the stored one is refused instead of overwriting it.
    const bases = useRef(new Map<string, string>());
    const timer = useRef<number | null>(null);
    const saving = useRef<Promise<boolean>>(Promise.resolve(true));

    useEffect(() => {
        let live = true;
        Promise.all([
            listOf<NamedRoom>(projectId, "room"),
            listOf<Character>(projectId, "character"),
            listOf<Item>(projectId, "item").catch(() => []),
            listOf<Stat>(projectId, "stat").catch(() => []),
            listOf<Pick<Act, "id" | "goals">>(projectId, "act").catch(() => []),
            listOf<GameSettings>(projectId, "game").catch(() => []),
        ]).then(
            ([rooms, characters, items, stats, acts, game]) => {
                if (!live) return;
                const all: Owner[] = [
                    ...rooms.map((object): Owner => ({ kind: "room", object })),
                    ...characters.map((object): Owner => ({ kind: "character", object })),
                ];
                for (const o of all) bases.current.set(keyOf(o), objectVersion(o.kind, o.object as unknown as Record<string, unknown>));
                setOwners(all);
                setNames({
                    items, stats,
                    goals: new Map(acts.flatMap((a) => goalTree(a.goals).map(({ goal }) => [goal.id, goal.name] as const))),
                    protagonist: game[0]?.protagonist.name ?? "The protagonist",
                });
                const first = all.find((o) => reactionsOf(o).length > 0) ?? all[0];
                setSelected((s) => (s && all.some((o) => keyOf(o) === s) ? s : first ? keyOf(first) : null));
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
        const base = bases.current.get(keyOf(owner));
        const res = await fetch(`/api/projects/${projectId}/game/objects/${owner.kind}/${encodeURIComponent(owner.object.id)}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json", ...(base ? { "If-Match": `"${base}"` } : {}) },
            body: JSON.stringify(owner.object),
        }).catch(() => null);
        if (res?.status === 409) {
            // Changed elsewhere since it was loaded: show the stored one, and drop this edit.
            const body = (await res.json().catch(() => null)) as { error?: string; object?: Owner["object"] } | null;
            if (body?.object) {
                const latest = { kind: owner.kind, object: body.object } as Owner;
                bases.current.set(keyOf(latest), objectVersion(latest.kind, latest.object as unknown as Record<string, unknown>));
                setOwners((list) => list?.map((o) => (keyOf(o) === keyOf(latest) ? latest : o)) ?? list);
            }
            pending.current = null;
            setSave({ state: "failed", reason: `${body?.error ?? "It was changed elsewhere"}. The latest version is shown now: make your change again.` });
            return false;
        }
        if (res?.ok) {
            const saved = await savedObject(res);
            if (saved) bases.current.set(keyOf(owner), objectVersion(owner.kind, saved));
        }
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

    /** Before a play: the pending edit saved, and the room's scene to start at. */
    const prepareScene = (room: string, cutscene: number) => async () => {
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = null;
        if (!(await flush())) return { problem: "the latest edit is not saved yet" };
        return { start: { room, cutscene } };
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

    const currentKind = current?.kind;
    const currentId = current?.object.id;
    useEffect(() => {
        if (!currentKind || currentId === undefined) return;
        showAddress(editorHref(projectId, { kind: "cutscene", owner: { kind: currentKind, id: currentId }, scene: shownIndex || undefined }));
    }, [projectId, currentKind, currentId, shownIndex]);

    const movers = useMemo(() => moverNames(owners?.flatMap((o) => (o.kind === "room" ? [o.object] : [])) ?? []), [owners]);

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
            mover: (id) => movers.get(id) ?? id,
            object: (id) => refName(refs, "objects", id),
            ranking: (id) => refName(refs, "rankings", id),
            instrument: (id) => refName(refs, "instruments", id),
            hotspot: (id) => refName(refs, "hotspots", id),
            question: (id) => refName(refs, "questions", id),
        });
    }, [reactions, shownIndex, owners, names, movers, refs]);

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
                {/* The act picked hides the owners of other acts, not the one open. */}
                {owners.filter((o) => o.kind === kind && (keyOf(o) === selected || (actFilter?.shows(o.kind, o.object.id) ?? true))).map((o) => {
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
                                    {current.kind === "room" ? (
                                        <>Entering <NameLink target={{ kind: "room", id: current.object.id }}>{current.object.place.name || current.object.id}</NameLink></>
                                    ) : (
                                        <><NameLink target={{ kind: "character", id: current.object.id }}>{current.object.name}</NameLink> reaches the goal</>
                                    )}
                                </h2>
                                <span
                                    role={save.state === "failed" ? "alert" : "status"}
                                    className={cn("ml-auto text-xs", save.state === "failed" ? "text-danger" : "text-text-muted")}
                                >
                                    {saveText}{save.state === "failed" ? `: ${save.reason}` : ""}
                                </span>
                            </div>
                            {current.kind === "character" && <CharacterPages id={current.object.id} except="cutscene" />}
                            <p className="text-xs text-text-muted">
                                {current.kind === "room"
                                    ? "Plays once, the first time the room is shown in a play. The first scene whose conditions hold runs."
                                    : "Plays when a conversation with this character reaches its goal. The first scene whose conditions hold runs."}
                            </p>
                            <ReactionList
                                label="Scene"
                                value={reactions}
                                refs={refs}
                                onChange={(next) => update(current, next)}
                                onDuplicate={(i) => {
                                    // The copy goes right after its scene, and the preview shows it.
                                    update(current, duplicateAt(reactions, i));
                                    setPreviewIndex(i + 1);
                                }}
                            />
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
                                        <option key={i} value={i}>{`Scene ${i + 1}: when ${whenSummary(r.when, (id) => names.goals.get(id) ?? id, (condition, id) => conditionRefName(refs, condition, id))}`}</option>
                                    ))}
                                </select>
                            )}
                            <ScreenplayPreview steps={steps} conversations={conversations} />
                            {current.kind === "room" && reactions[shownIndex] && (
                                <PlayInGameButton
                                    projectId={projectId}
                                    label={`Play scene ${shownIndex + 1} in the game`}
                                    prepare={prepareScene(current.object.id, shownIndex)}
                                    className="w-full"
                                />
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
