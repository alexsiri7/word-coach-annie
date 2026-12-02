"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Clapperboard, DoorOpen, Gamepad2, MessagesSquare, Puzzle, XCircle, type LucideIcon } from "lucide-react";
import { ExportGameButton } from "@/components/game-editor/export-game-button";
import { KINDS, type EditableKind } from "@/components/game-editor/game-objects-editor";
import { errorMessage } from "@/lib/response-error";
import type { Finding, LintResult } from "@/lib/game/lint";
import type { Character, GameObjectKind, Room } from "@/schemas/game-objects";
import { cn } from "@/lib/utils";

type Editor = "game" | "conversations" | "cutscenes" | "puzzles" | "rooms";
type Count = { count: number } | { error: string };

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

/** Each tile's count; a list that fails to load fails only the tiles that count it. */
function countGame(projectId: string): Record<Editor, Promise<number>> {
    const list = (kind: GameObjectKind) =>
        getJson<{ objects: Listed[] }>(`/api/projects/${projectId}/game/objects?kind=${kind}`, "Could not load the game's objects").then((r) => r.objects);
    const otherObjects = Promise.all(KINDS.filter((k) => k !== "game" && k !== "character").map(list));
    const characters = list("character");
    const rooms = list("room");
    return {
        game: Promise.all([otherObjects, characters]).then(([lists, c]) => lists.reduce((n, l) => n + l.length, c.length)),
        conversations: list("conversation").then((l) => l.length),
        cutscenes: Promise.all([rooms, characters]).then(
            ([r, c]) => r.filter((room) => room.onStart?.length).length + c.filter((character) => character.onGoal?.length).length,
        ),
        puzzles: list("puzzle").then((l) => l.length),
        rooms: rooms.then((r) => r.length),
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

/** "A", "A and B", "A, B and C". */
const listed = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** A GAME project's home: a tile per game editor with its count, the linter's findings and the export. */
export function GameLanding({ projectId }: { projectId: string }) {
    const [counts, setCounts] = useState<Partial<Record<Editor, Count>>>({});
    const [lint, setLint] = useState<LintResult | null>(null);
    const [lintError, setLintError] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        const counting = countGame(projectId);
        for (const { editor } of TILES) {
            counting[editor].then(
                (count) => live && setCounts((c) => ({ ...c, [editor]: { count } })),
                (error: Error) => live && setCounts((c) => ({ ...c, [editor]: { error: error.message } })),
            );
        }
        getJson<LintResult>(`/api/projects/${projectId}/game/lint`, "Could not check the game").then(
            (result) => live && setLint(result),
            (error: Error) => live && setLintError(error.message),
        );
        return () => {
            live = false;
        };
    }, [projectId]);

    const uncounted = TILES.filter(({ editor }) => counts[editor] && "error" in counts[editor]).map(({ name }) => name);

    return (
        <div className="h-full overflow-y-auto">
            <div className="max-w-4xl mx-auto p-4 md:p-8 space-y-8">
                <div className="flex items-start gap-3">
                    <h1 className="text-lg font-medium text-text-primary">Game</h1>
                    <ExportGameButton projectId={projectId} />
                </div>

                <nav aria-label="Game editors">
                    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        {TILES.map(({ editor, name, icon: Icon, description, noun }) => {
                            const count = counts[editor];
                            const failed = count && "error" in count;
                            return (
                                <li key={editor}>
                                    <Link
                                        href={`/project/${projectId}/${editor}`}
                                        className="glass-card p-4 h-full flex flex-col gap-2 hover:border-accent/40"
                                        data-testid={`game-tile-${editor}`}
                                    >
                                        <span className="flex items-center gap-2">
                                            <Icon className="h-4 w-4 text-accent" aria-hidden="true" />
                                            <span className="font-medium text-sm text-text-primary">{name}</span>
                                            <span
                                                className={cn("ml-auto text-xs tabular-nums", failed ? "text-danger" : "text-text-muted")}
                                                title={failed ? `Could not count: ${count.error}` : undefined}
                                                data-testid="game-tile-count"
                                            >
                                                {!count ? "…" : failed ? "—" : plural(count.count, noun)}
                                            </span>
                                        </span>
                                        <span className="text-xs text-text-muted leading-relaxed">{description}</span>
                                    </Link>
                                </li>
                            );
                        })}
                    </ul>
                    {uncounted.length > 0 && (
                        <p className="mt-2 text-sm text-danger">
                            Could not count {listed(uncounted)} — reload to try again.
                        </p>
                    )}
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
            <p className="text-sm text-text-secondary">The linter found no errors or warnings.</p>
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
