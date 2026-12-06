"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, BookOpen, CheckCircle2, Clapperboard, DoorOpen, Gamepad2, MessagesSquare, Puzzle as PuzzleIcon, XCircle } from "lucide-react";
import { ExportGameButton } from "./export-game-button";
import { KINDS } from "./game-objects-editor";
import { ShareButton } from "@/components/share-dialog";
import { Button } from "@/components/ui/button";
import { editorHref, findingHref, type EditorTarget } from "@/lib/game/editor-href";
import type { LintResult } from "@/lib/game/lint";
import { errorMessage } from "@/lib/response-error";

type Counts = Record<"objects" | "conversations" | "cutscenes" | "puzzles" | "rooms", number>;

interface Tile {
    key: keyof Counts;
    /** The editor's list. */
    target: EditorTarget;
    name: string;
    description: string;
    icon: typeof Gamepad2;
    noun: [string, string];
}

const TILES: Tile[] = [
    { key: "objects", target: { kind: "item" }, name: "Game objects", description: "Items, characters, props, flags, stats, acts, worlds and models.", icon: Gamepad2, noun: ["object", "objects"] },
    { key: "conversations", target: { kind: "conversation" }, name: "Conversations", description: "What each character improvises, and the goal of the talk.", icon: MessagesSquare, noun: ["conversation", "conversations"] },
    { key: "cutscenes", target: { kind: "cutscene" }, name: "Cutscenes", description: "Each room's opening scene and each character's goal reaction, as a screenplay.", icon: Clapperboard, noun: ["cutscene", "cutscenes"] },
    { key: "puzzles", target: { kind: "puzzle" }, name: "Puzzle chart", description: "How the puzzles depend on each other, from the first to the last.", icon: PuzzleIcon, noun: ["puzzle", "puzzles"] },
    { key: "rooms", target: { kind: "room" }, name: "Rooms", description: "Floors, hotspots and exits, drawn over the game's own screenshots.", icon: DoorOpen, noun: ["room", "rooms"] },
];

/** The game objects page's kinds, less the game's own settings. */
const OBJECT_KINDS = KINDS.filter((kind) => kind !== "game");

async function listOf(projectId: string, kind: string): Promise<Record<string, unknown>[]> {
    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${kind}`);
    if (!res.ok) throw new Error(await errorMessage(res, `Could not load the game's ${kind}s`));
    return ((await res.json()) as { objects: Record<string, unknown>[] }).objects;
}

const reactionsIn = (object: Record<string, unknown>, field: string) => (Array.isArray(object[field]) ? (object[field] as unknown[]).length : 0);

/**
 * A GAME project's home (issue 1684): a tile per game editor with what it holds, the linter's
 * findings, and Export; the story (outline, scenes and story bible) is a tile and a header link away. Writing projects keep the manuscript view.
 */
export function GameLanding({ projectId, title }: { projectId: string; title: string }) {
    const [counts, setCounts] = useState<Counts | null>(null);
    const [countsError, setCountsError] = useState<string | null>(null);
    const [countsAttempt, setCountsAttempt] = useState(0);
    const [lint, setLint] = useState<LintResult | null>(null);
    const [lintError, setLintError] = useState<string | null>(null);
    const [lintAttempt, setLintAttempt] = useState(0);

    useEffect(() => {
        let live = true;
        Promise.all([
            Promise.all(OBJECT_KINDS.map((k) => listOf(projectId, k))),
            listOf(projectId, "conversation"),
            listOf(projectId, "puzzle"),
            listOf(projectId, "room"),
        ]).then(
            ([objects, conversations, puzzles, rooms]) => {
                if (!live) return;
                const characters = objects[OBJECT_KINDS.indexOf("character")];
                setCounts({
                    objects: objects.reduce((n, list) => n + list.length, 0),
                    conversations: conversations.length,
                    cutscenes: rooms.reduce((n, r) => n + reactionsIn(r, "onStart"), 0) + characters.reduce((n, c) => n + reactionsIn(c, "onGoal"), 0),
                    puzzles: puzzles.length,
                    rooms: rooms.length,
                });
            },
            (e: Error) => live && setCountsError(e.message),
        );
        return () => {
            live = false;
        };
    }, [projectId, countsAttempt]);

    useEffect(() => {
        let live = true;
        fetch(`/api/projects/${projectId}/game/lint`)
            .then(async (res) => (res.ok ? ((await res.json()) as LintResult) : Promise.reject(new Error(await errorMessage(res, "Could not check the game")))))
            .then((result) => live && setLint(result), (e: Error) => live && setLintError(e.message));
        return () => {
            live = false;
        };
    }, [projectId, lintAttempt]);

    const retryCounts = () => {
        setCountsError(null);
        setCountsAttempt((n) => n + 1);
    };
    const retryLint = () => {
        setLintError(null);
        setLintAttempt((n) => n + 1);
    };

    const findings = lint ? [...lint.errors, ...lint.warnings] : [];

    return (
        <div className="flex h-screen flex-col">
            <div className="h-0.5 accent-gradient flex-shrink-0" />
            <header className="flex items-center gap-3 border-b border-border bg-surface-raised px-4 py-2.5 flex-shrink-0">
                <Link href="/" className="text-xs text-text-muted hover:text-text-primary">Projects</Link>
                <span className="text-text-muted">/</span>
                <h1 className="flex-1 truncate text-sm font-medium">{title}</h1>
                <Link
                    href={`/project/${projectId}?view=story`}
                    className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-text-muted hover:bg-surface hover:text-text-primary"
                >
                    <BookOpen className="h-3.5 w-3.5" aria-hidden /> <span className="sr-only sm:not-sr-only">Story</span>
                </Link>
                <ExportGameButton projectId={projectId} />
                <ShareButton projectId={projectId} projectTitle={title} />
            </header>
            <main className="flex-1 overflow-y-auto">
                <div className="mx-auto max-w-5xl space-y-8 p-6">
                    {countsError && <Failure message={countsError} onRetry={retryCounts} />}
                    <section aria-label="Game editors" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {TILES.map((tile) => {
                            const Icon = tile.icon;
                            const n = counts?.[tile.key];
                            return (
                                <Link
                                    key={tile.key}
                                    href={editorHref(projectId, tile.target)}
                                    className="group rounded-xl border border-border bg-surface-raised p-4 transition-colors hover:border-accent/50"
                                >
                                    <div className="flex items-center gap-2">
                                        <Icon className="h-5 w-5 text-accent" aria-hidden />
                                        <h2 className="font-medium">{tile.name}</h2>
                                    </div>
                                    <p className="mt-2 text-sm text-text-muted">{tile.description}</p>
                                    <p className="mt-3 text-xs tabular-nums text-text-muted" data-testid={`count-${tile.key}`}>
                                        {n === undefined ? (countsError ? "–" : "…") : `${n} ${tile.noun[n === 1 ? 0 : 1]}`}
                                    </p>
                                </Link>
                            );
                        })}
                        <Link
                            href={`/project/${projectId}?view=story`}
                            className="group rounded-xl border border-border bg-surface-raised p-4 transition-colors hover:border-accent/50"
                        >
                            <div className="flex items-center gap-2">
                                <BookOpen className="h-5 w-5 text-accent" aria-hidden />
                                <h2 className="font-medium">Story</h2>
                            </div>
                            <p className="mt-2 text-sm text-text-muted">The outline&apos;s acts, chapters and scenes with their prose, and the story bible.</p>
                        </Link>
                    </section>
                    <section aria-label="Check" className="rounded-xl border border-border bg-surface-raised p-4">
                        <div className="flex items-center gap-2">
                            {lintError ? (
                                <XCircle className="h-5 w-5 text-red-500" aria-hidden />
                            ) : lint && lint.errors.length === 0 ? (
                                <CheckCircle2 className="h-5 w-5 text-green-600" aria-hidden />
                            ) : (
                                <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
                            )}
                            <h2 className="font-medium">Check</h2>
                            <span className="text-sm text-text-muted" data-testid="check-summary">
                                {lintError
                                    ? "Not checked"
                                    : lint === null
                                    ? "Checking…"
                                    : `${lint.errors.length} ${lint.errors.length === 1 ? "error" : "errors"}, ${lint.warnings.length} ${lint.warnings.length === 1 ? "warning" : "warnings"}`}
                            </span>
                        </div>
                        {lintError && (
                            <div className="mt-2">
                                <Failure message={lintError} onRetry={retryLint} />
                            </div>
                        )}
                        {lint && findings.length === 0 && <p className="mt-2 text-sm text-text-muted">No errors or warnings.</p>}
                        {findings.length > 0 && (
                            <ul className="mt-3 space-y-1.5">
                                {findings.map((f, i) => (
                                    <li key={i} className="flex items-start gap-2 text-sm">
                                        {f.severity === "error" ? (
                                            <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0 text-red-500" aria-label="Error" />
                                        ) : (
                                            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-500" aria-label="Warning" />
                                        )}
                                        <Link href={findingHref(projectId, f)} className="hover:underline">
                                            {f.message}
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </section>
                </div>
            </main>
        </div>
    );
}

function Failure({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <p role="alert" className="flex items-center gap-2 text-sm text-red-500">
            {message}
            <Button variant="outline" size="sm" onClick={onRetry}>
                Retry
            </Button>
        </p>
    );
}
