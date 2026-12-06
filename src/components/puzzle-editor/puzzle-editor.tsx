"use client";

import { ActTagsEditor, type ActFilter } from "@/components/game-editor/act-filter";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import { ConditionFields, ConditionList, EffectList, defaultCondition } from "@/components/game-editor/rule-editor";
import { useGameRefs } from "@/components/game-editor/use-game-refs";
import { editorHref, showAddress } from "@/lib/game/editor-href";
import { goalTree } from "@/lib/game/goal-tree";
import { moverNames, type NamedRoom } from "@/lib/game/hotspot-names";
import { freshPuzzleId, layoutPuzzleChart, type ChartGoal } from "@/lib/game/puzzle-chart";
import { idProblem, type Act, type Puzzle } from "@/schemas/game-objects";
import { PuzzleCanvas } from "./puzzle-canvas";

const AUTOSAVE_MS = 800;

type SaveState = "saved" | "unsaved" | "saving";
const SAVE_LABELS: Record<SaveState, string> = { saved: "Saved", unsaved: "Unsaved changes", saving: "Saving…" };

type Load = { state: "loading" } | { state: "failed"; message: string } | { state: "loaded" };

interface UsedBy {
    kind: string;
    id: string;
}

/** A puzzle as it is saved: the read-only fields a list returns (dependsOn, unlocks) are left out. */
function savable(p: Puzzle & { dependsOn?: unknown; unlocks?: unknown }): Puzzle {
    const { id, name, requires, solvedWhen, grants } = p;
    return { id, name, requires, solvedWhen, grants };
}

async function listOf<T>(projectId: string, kind: string): Promise<T[]> {
    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${kind}`);
    if (!res.ok) throw new Error(await errorMessage(res, `Could not load the game's ${kind}s`));
    return ((await res.json()) as { objects: T[] }).objects;
}

/**
 * A GAME project's puzzle chart beside the selected puzzle's fields. The chart's arrows come from the
 * puzzles themselves (a puzzle that grants a flag another requires comes before it), so they move as
 * the rules are edited. Edits save shortly after they are made; a refused save shows the server's reason.
 * `puzzleId` is the page's address (`editorHref`): the chart opens on that puzzle, follows the address
 * when it changes, and keeps it showing what is selected.
 */
export function PuzzleEditor({ projectId, puzzleId = null, actFilter }: { projectId: string; puzzleId?: string | null; actFilter?: ActFilter }) {
    const [load, setLoad] = useState<Load>({ state: "loading" });
    const [puzzles, setPuzzles] = useState<Puzzle[]>([]);
    const [acts, setActs] = useState<Act[]>([]);
    const [movers, setMovers] = useState<ReadonlyMap<string, string>>(new Map());
    const [selectedId, setSelectedId] = useState<string | null>(puzzleId);
    const [address, setAddress] = useState(puzzleId);
    if (address !== puzzleId) {
        setAddress(puzzleId);
        setSelectedId(puzzleId);
    }
    const [saveState, setSaveState] = useState<SaveState>("saved");
    const [saveError, setSaveError] = useState<string | null>(null);
    const [newId, setNewId] = useState("");
    const [newIdError, setNewIdError] = useState<string | null>(null);
    const [pendingDelete, setPendingDelete] = useState<{ id: string; usedBy: UsedBy[] } | null>(null);
    const { refs, reload: reloadRefs } = useGameRefs(projectId);
    const dirty = useRef(new Map<string, Puzzle>());
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        let live = true;
        Promise.all([listOf<Puzzle>(projectId, "puzzle"), listOf<Act>(projectId, "act"), listOf<NamedRoom>(projectId, "room")])
            .then(([p, a, rooms]) => {
                if (!live) return;
                setPuzzles(p.map(savable));
                setActs(a);
                setMovers(moverNames(rooms));
                setLoad({ state: "loaded" });
            })
            .catch((e: Error) => live && setLoad({ state: "failed", message: e.message }));
        return () => {
            live = false;
        };
    }, [projectId]);

    const flush = useCallback(async () => {
        timer.current = null;
        const batch = [...dirty.current.values()];
        dirty.current.clear();
        if (batch.length === 0) return;
        setSaveState("saving");
        for (const puzzle of batch) {
            let res: Response | null = null;
            try {
                res = await fetch(`/api/projects/${projectId}/game/objects/puzzle/${encodeURIComponent(puzzle.id)}`, {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(puzzle),
                });
            } catch {
                res = null;
            }
            if (!res?.ok) {
                setSaveError(`Puzzle "${puzzle.id}" was not saved: ${res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server"}`);
                setSaveState("unsaved");
                return;
            }
        }
        setSaveError(null);
        setSaveState(dirty.current.size > 0 ? "unsaved" : "saved");
    }, [projectId]);

    const queueSave = useCallback(
        (puzzle: Puzzle) => {
            dirty.current.set(puzzle.id, puzzle);
            setSaveState("unsaved");
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(() => void flush(), AUTOSAVE_MS);
        },
        [flush],
    );

    useEffect(() => () => {
        if (timer.current) {
            clearTimeout(timer.current);
            void flush();
        }
    }, [flush]);

    const update = (puzzle: Puzzle) => {
        setPuzzles((list) => list.map((p) => (p.id === puzzle.id ? puzzle : p)));
        queueSave(puzzle);
    };

    const goals: ChartGoal[] = useMemo(
        () => acts.flatMap((a) => goalTree(a.goals).map(({ goal, parents }) => ({ id: goal.id, name: goal.name, act: a.id, depth: parents.length, parent: (goal.goals?.length ?? 0) > 0 }))),
        [acts],
    );
    // The act picked charts its goals and the puzzles filed under it, and keeps the one open.
    const picked = actFilter?.picked ?? null;
    const shows = actFilter?.shows;
    const chartPuzzles = useMemo(() => puzzles.filter((p) => p.id === selectedId || (shows?.("puzzle", p.id) ?? true)), [puzzles, selectedId, shows]);
    const chartGoals = useMemo(() => (picked === null ? goals : goals.filter((g) => g.act === picked)), [goals, picked]);
    const chart = useMemo(() => layoutPuzzleChart(chartPuzzles, chartGoals), [chartPuzzles, chartGoals]);
    const selected = puzzles.find((p) => p.id === selectedId) ?? null;

    useEffect(() => {
        if (load.state === "loaded") showAddress(editorHref(projectId, { kind: "puzzle", id: selectedId ?? undefined }));
    }, [projectId, load.state, selectedId]);

    const add = () => {
        const id = newId.trim() || freshPuzzleId(puzzles.map((p) => p.id));
        const problem = idProblem(id) ?? (puzzles.some((p) => p.id === id) ? `another puzzle has the id "${id}"` : null);
        if (problem) {
            setNewIdError(problem);
            return;
        }
        const puzzle: Puzzle = { id, name: id, requires: [], solvedWhen: defaultCondition("flag", refs), grants: [] };
        setPuzzles((list) => [...list, puzzle]);
        setSelectedId(id);
        setNewId("");
        setNewIdError(null);
        queueSave(puzzle);
    };

    const remove = async (id: string, confirm: boolean) => {
        const res = await fetch(`/api/projects/${projectId}/game/objects/puzzle/${encodeURIComponent(id)}${confirm ? "?confirm=true" : ""}`, {
            method: "DELETE",
        }).catch(() => null);
        if (!res?.ok) {
            // A puzzle never saved is only in the editor: drop it.
            if (res?.status === 404) {
                dirty.current.delete(id);
                setPuzzles((list) => list.filter((p) => p.id !== id));
                setSelectedId(null);
                return;
            }
            setSaveError(`Puzzle "${id}" was not deleted: ${res ? await errorMessage(res, `the server answered ${res.status}`) : "could not reach the server"}`);
            return;
        }
        const body = (await res.json()) as { deleted: boolean; usedBy: UsedBy[] };
        if (!body.deleted) {
            setPendingDelete({ id, usedBy: body.usedBy });
            return;
        }
        dirty.current.delete(id);
        setPendingDelete(null);
        setPuzzles((list) => list.filter((p) => p.id !== id));
        setSelectedId(null);
        reloadRefs();
    };

    if (load.state === "loading") return <p className="p-6 text-sm text-text-muted">Loading puzzles…</p>;
    if (load.state === "failed") return <p role="alert" className="p-6 text-sm text-danger">{load.message}</p>;

    return (
        <div className="flex flex-1 min-h-0 flex-col md:flex-row overflow-hidden">
            <div className="h-[45dvh] md:h-auto md:flex-1 flex-shrink-0 overflow-auto bg-surface" data-testid="puzzle-chart-pane">
                {puzzles.length === 0 && goals.length === 0 ? (
                    <p className="p-6 text-sm text-text-muted">No puzzles yet. Add the first one to start the chart.</p>
                ) : (
                    <PuzzleCanvas puzzles={chartPuzzles} goals={chartGoals} movers={movers} chart={chart} selectedId={selectedId} onSelect={setSelectedId} />
                )}
            </div>
            <aside className="flex-1 md:flex-none md:w-96 w-full min-h-0 border-t md:border-t-0 md:border-l border-border bg-surface-raised overflow-y-auto p-4 space-y-4 text-sm">
                <div className="flex items-center justify-between gap-2">
                    <span className={cn("text-xs", saveError ? "text-danger" : "text-text-muted")} role="status">{SAVE_LABELS[saveState]}</span>
                    <span className="text-xs text-text-muted">{chartPuzzles.length === puzzles.length ? `${puzzles.length} puzzles` : `${chartPuzzles.length} of ${puzzles.length} puzzles`}</span>
                </div>
                {saveError && <p role="alert" className="text-xs text-danger">{saveError}</p>}
                <form
                    className="flex items-start gap-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        add();
                    }}
                >
                    <div className="flex-1">
                        <Input
                            aria-label="New puzzle id"
                            placeholder="New puzzle id"
                            className="h-8"
                            value={newId}
                            onChange={(e) => setNewId(e.target.value)}
                            aria-invalid={newIdError !== null || undefined}
                        />
                        {newIdError && <span className="block mt-1 text-xs text-danger">{newIdError}</span>}
                    </div>
                    <Button type="submit" size="sm" className="h-8">
                        <Plus className="h-4 w-4 mr-1" /> Add puzzle
                    </Button>
                </form>
                {selected ? (
                    <>
                        {actFilter && <ActTagsEditor filter={actFilter} kind="puzzle" id={selected.id} />}
                        <PuzzleFields
                            key={selected.id}
                            puzzle={selected}
                            refs={refs}
                            onChange={update}
                            onDelete={() => void remove(selected.id, false)}
                        />
                    </>
                ) : (
                    <p className="text-xs text-text-muted">Pick a puzzle in the chart to edit it. An arrow runs from a puzzle that grants a flag to each puzzle that needs it.</p>
                )}
                {pendingDelete && (
                    <div role="alertdialog" aria-label="Puzzle in use" className="rounded-md border border-danger/50 p-3 space-y-2">
                        <p className="text-xs">{`"${pendingDelete.id}" is used by: ${pendingDelete.usedBy.map((u) => `${u.kind} ${u.id}`).join(", ")}. Delete it anyway?`}</p>
                        <div className="flex gap-2">
                            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setPendingDelete(null)}>Keep it</Button>
                            <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => void remove(pendingDelete.id, true)}>Delete anyway</Button>
                        </div>
                    </div>
                )}
            </aside>
        </div>
    );
}

function PuzzleFields({ puzzle, refs, onChange, onDelete }: {
    puzzle: Puzzle;
    refs: ReturnType<typeof useGameRefs>["refs"];
    onChange: (p: Puzzle) => void;
    onDelete: () => void;
}) {
    return (
        <div className="space-y-4" data-testid="puzzle-panel">
            <div>
                <span className="tag-pill text-accent">Puzzle</span>
                <span className="ml-2 text-xs text-text-muted font-mono">{puzzle.id}</span>
            </div>
            <label className="block">
                <span className="block text-xs font-medium text-text-muted mb-1">Name</span>
                <Input className="h-8" value={puzzle.name} onChange={(e) => onChange({ ...puzzle, name: e.target.value })} />
            </label>
            <section className="space-y-1">
                <h3 className="text-xs font-medium text-text-muted">Needs (available when all hold)</h3>
                <ConditionList value={puzzle.requires} refs={refs} emptyText="Available from the start" onChange={(requires) => onChange({ ...puzzle, requires })} />
            </section>
            <section className="space-y-1">
                <h3 className="text-xs font-medium text-text-muted">Done when</h3>
                <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1.5">
                    <ConditionFields value={puzzle.solvedWhen} refs={refs} label="Done when" onChange={(solvedWhen) => onChange({ ...puzzle, solvedWhen })} />
                </div>
            </section>
            <section className="space-y-1">
                <h3 className="text-xs font-medium text-text-muted">Grants (run when it is done)</h3>
                <EffectList value={puzzle.grants} refs={refs} label="Grant" onChange={(grants) => onChange({ ...puzzle, grants })} />
            </section>
            <Button variant="ghost" size="sm" className="w-full text-danger hover:text-danger-hover hover:bg-danger/10" onClick={onDelete}>
                <Trash2 className="h-4 w-4 mr-1.5" /> Delete puzzle
            </Button>
        </div>
    );
}
