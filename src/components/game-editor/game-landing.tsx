"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clapperboard, DoorOpen, Gamepad2, MessagesSquare, Puzzle, XCircle, type LucideIcon } from "lucide-react";
import { ExportGameButton } from "@/components/game-editor/export-game-button";
import { KINDS, type EditableKind } from "@/components/game-editor/game-objects-editor";
import { errorMessage } from "@/lib/response-error";
import type { Finding, LintResult } from "@/lib/game/lint";
import type { Character, GameObjectKind, Room } from "@/schemas/game-objects";
import { cn } from "@/lib/utils";

type Editor = "game" | "conversations" | "cutscenes" | "puzzles" | "rooms";
type Counts = Record<Editor, number>;

const TILES: { editor: Editor; name: string; icon: LucideIcon; description: string; noun: [string, string] }[] = [
    { editor: "game", name: "Game objects", icon: Gamepad2, description: "Items, flags, stats, acts, worlds, characters, props and models.", noun: ["object", "objects"] },
    { editor: "conversations", name: "Conversations", icon: MessagesSquare, description: "Dialogue trees and improvised talks with characters.", noun: ["conversation", "conversations"] },
    { editor: "cutscenes", name: "Cutscenes", icon: Clapperboard, description: "Room openings and characters' goal reactions, played as a screenplay.", noun: ["cutscene", "cutscenes"] },
    { editor: "puzzles", name: "Puzzle chart", icon: Puzzle, description: "What each puzzle needs, what solves it and what it grants.", noun: ["puzzle", "puzzles"] },
    { editor: "rooms", name: "Rooms", icon: DoorOpen, description: "Scenes, floors and hotspots, drawn over their location.", noun: ["room", "rooms"] },
];

type Listed = { id: string } & Partial<Pick<Room, "onStart"> & Pick<Character, "onGoal">>;

async function getJson<T>(url: string, failure: string): Promise<T> {
    const res = await fetch(url).catch(() => null);
    if (!res?.ok) throw new Error(res ? await errorMessage(res, failure) : "Could not reach the server");
    return (await res.json()) as T;
}

async function countGame(projectId: string): Promise<Counts> {
    const list = async (kind: GameObjectKind) =>
        (await getJson<{ objects: Listed[] }>(`/api/projects/${projectId}/game/objects?kind=${kind}`, "Could not load the game's objects")).objects;
    const objectKinds = KINDS.filter((k) => k !== "game");
    const [objectLists, puzzles, rooms, conversations] = await Promise.all([
        Promise.all(objectKinds.map(list)),
        list("puzzle"),
        list("room"),
        list("conversation"),
    ]);
    const characters = objectLists[objectKinds.indexOf("character")];
    return {
        game: objectLists.reduce((n, l) => n + l.length, 0),
        conversations: conversations.length,
        cutscenes: rooms.filter((r) => r.onStart?.length).length + characters.filter((c) => c.onGoal?.length).length,
        puzzles: puzzles.length,
        rooms: rooms.length,
    };
}

/** The page that edits a finding's object, by the object's kind. */
function editorOf(projectId: string, { kind, id }: Finding["object"]): string {
    const base = `/project/${projectId}`;
    switch (kind) {
        case "room": return `${base}/rooms/${encodeURIComponent(id)}`;
        case "conversation": return `${base}/conversations/${encodeURIComponent(id)}`;
        case "puzzle": return `${base}/puzzles`;
        default: return gameObjectsHref(base, kind, id);
    }
}

/** The game objects page opened on one object; a kind not edited there fails to type-check here. */
const gameObjectsHref = (base: string, kind: EditableKind, id: string) => `${base}/game?kind=${kind}&id=${encodeURIComponent(id)}`;

/** How a finding names its object: "Game settings", or the object's kind and id. */
function objectName({ kind, id }: Finding["object"]): string {
    return kind === "game" ? "Game settings" : `${kind} ${id}`;
}

const plural = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;

/** A GAME project's home: a tile per game editor with its count, the linter's findings and the export. */
export function GameLanding({ projectId }: { projectId: string }) {
    const [counts, setCounts] = useState<Counts | null>(null);
    const [countError, setCountError] = useState<string | null>(null);
    const [lint, setLint] = useState<LintResult | null>(null);
    const [lintError, setLintError] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        countGame(projectId).then(
            (c) => live && setCounts(c),
            (error: Error) => live && setCountError(error.message),
        );
        getJson<LintResult>(`/api/projects/${projectId}/game/lint`, "Could not check the game").then(
            (result) => live && setLint(result),
            (error: Error) => live && setLintError(error.message),
        );
        return () => {
            live = false;
        };
    }, [projectId]);

    return (
        <div className="h-full overflow-y-auto">
            <div className="max-w-4xl mx-auto p-4 md:p-8 space-y-8">
                <div className="flex items-start gap-3">
                    <h1 className="text-lg font-medium text-text-primary">Game</h1>
                    <ExportGameButton projectId={projectId} />
                </div>

                <nav aria-label="Game editors">
                    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {TILES.map(({ editor, name, icon: Icon, description, noun }) => (
                            <li key={editor}>
                                <Link
                                    href={`/project/${projectId}/${editor}`}
                                    className="glass-card p-4 h-full flex flex-col gap-2 hover:border-accent/40"
                                    data-testid={`game-tile-${editor}`}
                                >
                                    <span className="flex items-center gap-2">
                                        <Icon className="h-4 w-4 text-accent" aria-hidden="true" />
                                        <span className="font-medium text-sm text-text-primary">{name}</span>
                                        <span className="ml-auto text-xs text-text-muted tabular-nums" data-testid="game-tile-count">
                                            {counts ? plural(counts[editor], noun) : countError ? "" : "…"}
                                        </span>
                                    </span>
                                    <span className="text-xs text-text-muted leading-relaxed">{description}</span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                    {countError && <p className="mt-2 text-sm text-danger">{countError}</p>}
                </nav>

                <section aria-labelledby="game-check-heading" className="space-y-3">
                    <h2 id="game-check-heading" className="text-sm font-medium text-text-primary">Check</h2>
                    {lintError ? (
                        <p className="text-sm text-danger">{lintError}</p>
                    ) : !lint ? (
                        <p className="text-sm text-text-muted">Checking the game…</p>
                    ) : (
                        <CheckSummary projectId={projectId} lint={lint} />
                    )}
                </section>
            </div>
        </div>
    );
}

function CheckSummary({ projectId, lint }: { projectId: string; lint: LintResult }) {
    const findings = [...lint.errors, ...lint.warnings];
    if (findings.length === 0) {
        return (
            <p className="flex items-center gap-2 text-sm text-text-secondary">
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                No errors or warnings.
            </p>
        );
    }
    return (
        <>
            <p className="text-sm text-text-secondary" data-testid="game-check-counts">
                {plural(lint.errors.length, ["error", "errors"])}, {plural(lint.warnings.length, ["warning", "warnings"])}
            </p>
            <ul className="glass-card divide-y divide-border/40">
                {findings.map((finding, i) => {
                    const Icon = finding.severity === "error" ? XCircle : AlertTriangle;
                    return (
                        <li key={i} className="flex items-start gap-2 px-3 py-2 text-sm">
                            <Icon
                                className={cn("h-4 w-4 mt-0.5 flex-shrink-0", finding.severity === "error" ? "text-danger" : "text-warning")}
                                aria-label={finding.severity}
                            />
                            <span className="flex-1 min-w-0 text-text-secondary break-words">{finding.message}</span>
                            <Link href={editorOf(projectId, finding.object)} className="flex-shrink-0 text-xs text-accent hover:underline">
                                {objectName(finding.object)}
                            </Link>
                        </li>
                    );
                })}
            </ul>
        </>
    );
}
