"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiPath } from "@/lib/api-path";
import { errorMessage } from "@/lib/response-error";
import type { Content } from "@/lib/game/punland-prompt/domain";
import type {
    ExportFile,
    NamedSave,
    PreviewDeal,
    ReadSaveResult,
} from "@/lib/game/prompt-preview";
import type { Character, Condition } from "@/schemas/game-objects";
import { ConditionList, namesOf, optionText, type GameRefs } from "./rule-editor";

export interface PromptRenderPayload {
    files: ExportFile[];
    character: string;
    facts: unknown;
    reply: string;
}

export interface PromptRenderResult {
    system: string;
    reply: string;
    tools: unknown[];
    offered: string[];
    done: boolean;
    unknown: Record<string, string[]>;
    dealLines: Record<string, string[]>;
}

export interface PromptWorkerClient {
    render: (payload: PromptRenderPayload) => Promise<PromptRenderResult>;
    terminate: () => void;
}

function createBrowserWorkerClient(): PromptWorkerClient {
    const worker = new Worker("/punland-prompt/worker.mjs", { type: "module" });
    let nextId = 1;
    const pending = new Map<
        number,
        { resolve: (value: PromptRenderResult) => void; reject: (error: Error) => void }
    >();

    worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: PromptRenderResult; error?: string }>) => {
        const entry = pending.get(event.data.id);
        if (!entry) return;
        pending.delete(event.data.id);
        if (event.data.ok && event.data.result) entry.resolve(event.data.result);
        else entry.reject(new Error(event.data.error || "Prompt renderer failed"));
    };

    worker.onerror = (event: ErrorEvent) => {
        const err = new Error(event.message || "Prompt renderer worker failed to load");
        for (const entry of pending.values()) entry.reject(err);
        pending.clear();
    };

    return {
        render(payload) {
            return new Promise<PromptRenderResult>((resolve, reject) => {
                const id = nextId++;
                pending.set(id, { resolve, reject });
                worker.postMessage({ id, type: "render", payload });
            });
        },
        terminate() {
            for (const entry of pending.values()) entry.reject(new Error("Prompt preview cancelled"));
            pending.clear();
            worker.terminate();
        },
    };
}

interface LoadedExport {
    files: ExportFile[];
    content: Content;
    characterJson: string;
}

type PromptPreviewModule = typeof import("@/lib/game/prompt-preview");

export interface PromptPreviewProps {
    projectId: string;
    character: Character;
    refs: GameRefs;
    prepare: () => Promise<{ ok: true } | { problem: string }>;
    createClient?: () => PromptWorkerClient;
}

/**
 * Character page panel: lets an author pick a game state (or load a play save) and preview what
 * the character is told by Punland's own `promptPlan` and Python backend renderer (#1874).
 */
export function PromptPreview({
    projectId,
    character,
    refs,
    prepare,
    createClient = createBrowserWorkerClient,
}: PromptPreviewProps) {
    const [act, setAct] = useState<string>(() => refs.acts[0] ?? "");
    const [conditions, setConditions] = useState<Condition[]>([]);
    const [asked, setAsked] = useState<string[]>([]);
    const [given, setGiven] = useState<string[]>([]);
    const [reply, setReply] = useState("Hello.");

    const [saveText, setSaveText] = useState("");
    const [saves, setSaves] = useState<NamedSave[]>([]);
    const [saveIndex, setSaveIndex] = useState(0);
    const [saveProblem, setSaveProblem] = useState<string | null>(null);

    const [loaded, setLoaded] = useState<LoadedExport | null>(null);
    const [busy, setBusy] = useState<"idle" | "exporting" | "rendering">("idle");
    const [problem, setProblem] = useState<string | null>(null);
    const [workerFailed, setWorkerFailed] = useState(false);
    const [deals, setDeals] = useState<PreviewDeal[]>([]);
    const [result, setResult] = useState<PromptRenderResult | null>(null);

    const mountedRef = useRef(true);
    const workerRef = useRef<PromptWorkerClient | null>(null);
    const previewModRef = useRef<PromptPreviewModule | null>(null);
    const createClientRef = useRef(createClient);
    createClientRef.current = createClient;
    const exportSeqRef = useRef(0);
    const renderSeqRef = useRef(0);
    const exportingRef = useRef(false);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const saveFileInputRef = useRef<HTMLInputElement | null>(null);

    const activeSave = saves[saveIndex] ?? null;
    const characterJson = useMemo(() => JSON.stringify(character), [character]);
    const currentPicks = useMemo(
        () => ({ act, conditions, asked, given, reply, save: activeSave?.save ?? null }),
        [act, activeSave, asked, conditions, given, reply],
    );
    const picksRef = useRef(currentPicks);
    picksRef.current = currentPicks;
    const pickerKey = useMemo(() => JSON.stringify(currentPicks), [currentPicks]);
    const lastPickerKeyRef = useRef(pickerKey);
    const isStale = loaded !== null && loaded.characterJson !== characterJson;

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            workerRef.current?.terminate();
            workerRef.current = null;
        };
    }, []);

    const getPreviewModule = useCallback(async (): Promise<PromptPreviewModule> => {
        if (!previewModRef.current) {
            previewModRef.current = await import("@/lib/game/prompt-preview");
        }
        return previewModRef.current;
    }, []);

    const ensureWorker = useCallback((): PromptWorkerClient => {
        if (!workerRef.current) {
            workerRef.current = createClientRef.current();
        }
        return workerRef.current;
    }, []);

    const resetWorker = useCallback(() => {
        workerRef.current?.terminate();
        workerRef.current = null;
    }, []);

    const renderWithLoaded = useCallback(
        async (source: LoadedExport, forceNewWorker = false) => {
            const seq = ++renderSeqRef.current;
            setBusy("rendering");
            setProblem(null);
            setWorkerFailed(false);

            try {
                const mod = await getPreviewModule();
                if (!mountedRef.current || seq !== renderSeqRef.current) return;

                const picks = picksRef.current;
                const built = mod.previewState(source.content, character.id, {
                    act: picks.act,
                    conditions: picks.conditions,
                    asked: picks.asked,
                    given: picks.given,
                    save: picks.save,
                });
                if ("problem" in built) {
                    setDeals([]);
                    setResult(null);
                    setProblem(built.problem);
                    setBusy("idle");
                    return;
                }

                const nextDeals = mod.previewDeals(source.content, built.state, character.id);
                const builtFacts = mod.previewFacts(source.content, built.state, character.id, picks.reply);
                if ("problem" in builtFacts) {
                    setDeals(nextDeals);
                    setResult(null);
                    setProblem(builtFacts.problem);
                    setBusy("idle");
                    return;
                }

                if (forceNewWorker) resetWorker();
                const worker = ensureWorker();
                const rendered = await worker.render({
                    files: source.files,
                    character: character.id,
                    facts: builtFacts.facts,
                    reply: picks.reply,
                });
                if (!mountedRef.current || seq !== renderSeqRef.current) return;

                setDeals(nextDeals);
                setResult(rendered);
                setBusy("idle");
            } catch (error) {
                if (!mountedRef.current || seq !== renderSeqRef.current) return;
                setDeals([]);
                setResult(null);
                resetWorker();
                setWorkerFailed(true);
                setProblem(error instanceof Error ? error.message : String(error));
                setBusy("idle");
            }
        },
        [character.id, ensureWorker, getPreviewModule, resetWorker],
    );

    const loadedRef = useRef<LoadedExport | null>(null);
    loadedRef.current = loaded;

    const runPreview = useCallback(
        async (forceNewWorker = false) => {
            const exportSeq = ++exportSeqRef.current;
            ++renderSeqRef.current;
            if (debounceTimerRef.current) {
                clearTimeout(debounceTimerRef.current);
                debounceTimerRef.current = null;
            }
            exportingRef.current = true;
            const snapshot = characterJson;
            setBusy("exporting");
            setProblem(null);
            setWorkerFailed(false);

            const fail = (message: string) => {
                exportingRef.current = false;
                loadedRef.current = null;
                setLoaded(null);
                setDeals([]);
                setResult(null);
                setBusy("idle");
                setProblem(message);
            };

            try {
                const ready = await prepare().catch((e: unknown) => ({
                    problem: e instanceof Error ? e.message : String(e),
                }));
                if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                if ("problem" in ready) {
                    fail(ready.problem);
                    return;
                }

                const res = await fetch(apiPath`/api/projects/${projectId}/game/export`).catch(() => null);
                if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                if (!res) {
                    fail("Could not reach the server to export the game.");
                    return;
                }
                if (!res.ok) {
                    const reason = await errorMessage(res, `The game could not be exported (${res.status}).`);
                    if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                    fail(reason);
                    return;
                }

                const bundle = (await res.json()) as { files?: ExportFile[] };
                if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                const files = bundle.files ?? [];

                const mod = await getPreviewModule();
                if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                const parsed = mod.previewContent(files);
                if (!parsed.content) {
                    fail(
                        parsed.issues.map((i) => `${i.file}${i.field ? ` ${i.field}` : ""}: ${i.message}`).join("\n") ||
                            "The game bundle could not be read.",
                    );
                    return;
                }

                const nextLoaded: LoadedExport = { files, content: parsed.content, characterJson: snapshot };
                exportingRef.current = false;
                loadedRef.current = nextLoaded;
                setLoaded(nextLoaded);
                lastPickerKeyRef.current = JSON.stringify(picksRef.current);
                await renderWithLoaded(nextLoaded, forceNewWorker);
            } catch (error) {
                if (!mountedRef.current || exportSeq !== exportSeqRef.current) return;
                fail(error instanceof Error ? error.message : String(error));
            }
        },
        [characterJson, getPreviewModule, prepare, projectId, renderWithLoaded],
    );

    // Debounce re-renders on picker changes after the preview has been shown once.
    useEffect(() => {
        const current = loadedRef.current;
        if (!current || exportingRef.current || pickerKey === lastPickerKeyRef.current) return;
        const timer = setTimeout(() => {
            debounceTimerRef.current = null;
            const latest = loadedRef.current;
            if (!latest || exportingRef.current || pickerKey === lastPickerKeyRef.current) return;
            lastPickerKeyRef.current = pickerKey;
            void renderWithLoaded(latest);
        }, 250);
        debounceTimerRef.current = timer;
        return () => {
            clearTimeout(timer);
            if (debounceTimerRef.current === timer) debounceTimerRef.current = null;
        };
    }, [pickerKey, loaded, renderWithLoaded]);

    const applyReadSave = async (text: string) => {
        setSaveProblem(null);
        if (text.trim() === "") {
            setSaves([]);
            setSaveIndex(0);
            return;
        }
        try {
            const mod = await getPreviewModule();
            if (!mountedRef.current) return;
            const parsed: ReadSaveResult = mod.readSave(text);
            if ("problem" in parsed) {
                setSaveProblem(parsed.problem);
                return;
            }
            setSaves(parsed.saves);
            setSaveIndex(0);
            const first = parsed.saves[0]?.save;
            if (first?.act && refs.acts.includes(first.act)) {
                setAct(first.act);
            }
        } catch (error) {
            if (!mountedRef.current) return;
            setSaveProblem(error instanceof Error ? error.message : String(error));
        }
    };

    const toggleId = (list: string[], id: string, checked: boolean) =>
        checked ? (list.includes(id) ? list : [...list, id]) : list.filter((item) => item !== id);

    const characterDeals = character.deals ?? [];
    const unknownEntries = Object.entries(result?.unknown ?? {}).filter(([, ids]) => ids.length > 0);
    const actNames = namesOf(refs, "acts");

    return (
        <section
            aria-label="What this character is told"
            className="space-y-3 rounded-lg border border-border p-3"
            data-testid="prompt-preview"
        >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                    <h3 className="text-sm font-medium">What this character is told</h3>
                    <p className="text-[11px] text-text-muted">
                        Fresh chat with no earlier conversation. Runs Punland&apos;s own prompt planner and renderer in your browser without changing game data.
                    </p>
                </div>
                <Button
                    type="button"
                    size="sm"
                    disabled={busy !== "idle"}
                    onClick={() => void runPreview(false)}
                >
                    {busy === "exporting"
                        ? "Exporting…"
                        : busy === "rendering"
                          ? "Rendering…"
                          : "Show what they're told"}
                </Button>
            </div>

            {isStale && (
                <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs text-text-secondary">
                    Character edited — result is out of date until you click &ldquo;Show what they&apos;re told&rdquo; again.
                </p>
            )}

            <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs text-text-muted">
                        Act
                        <select
                            aria-label="Preview act"
                            className="h-8 rounded-md border border-border bg-surface-raised px-2 text-sm text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                            value={act}
                            onChange={(e) => setAct(e.target.value)}
                        >
                            {refs.acts.length === 0 && <option value="">(no acts)</option>}
                            {refs.acts.map((id) => (
                                <option key={id} value={id}>
                                    {optionText(id, actNames)}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="inline-flex flex-1 min-w-44 items-center gap-2 text-xs text-text-muted">
                        Player says
                        <Input
                            aria-label="Player says"
                            className="h-8 text-sm"
                            placeholder="Leave blank for opening turn"
                            value={reply}
                            onChange={(e) => setReply(e.target.value)}
                        />
                    </label>
                </div>

                <div>
                    <span className="mb-1 block text-[11px] uppercase tracking-wide text-text-muted">State conditions</span>
                    <ConditionList
                        label="State condition"
                        emptyText="Starting state"
                        value={conditions}
                        refs={refs}
                        exclude={["ran"]}
                        onChange={setConditions}
                    />
                </div>

                {characterDeals.length > 0 && (
                    <div className="space-y-1">
                        <span className="block text-[11px] uppercase tracking-wide text-text-muted">Deals state toggles</span>
                        <ul className="space-y-1">
                            {characterDeals.map((deal) => {
                                const canAsk = deal.reveal !== undefined;
                                const canGive = !(deal.repeat && !deal.reaches);
                                return (
                                    <li key={deal.id} className="flex flex-wrap items-center gap-3 text-xs">
                                        <span className="font-medium">{deal.id}</span>
                                        {canAsk && (
                                            <label className="inline-flex items-center gap-1">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`${deal.id}: Asked`}
                                                    checked={asked.includes(deal.id)}
                                                    onChange={(e) => setAsked((prev) => toggleId(prev, deal.id, e.target.checked))}
                                                />
                                                Asked
                                            </label>
                                        )}
                                        {canGive && (
                                            <label className="inline-flex items-center gap-1">
                                                <input
                                                    type="checkbox"
                                                    aria-label={`${deal.id}: Given`}
                                                    checked={given.includes(deal.id)}
                                                    onChange={(e) => setGiven((prev) => toggleId(prev, deal.id, e.target.checked))}
                                                />
                                                Given
                                            </label>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )}

                <details className="rounded-md border border-border p-2 text-xs">
                    <summary className="cursor-pointer font-medium text-text-secondary">
                        Start from a play save{activeSave ? ` (${activeSave.label})` : ""}
                    </summary>
                    <div className="mt-2 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                            <input
                                ref={saveFileInputRef}
                                type="file"
                                accept=".json,application/json"
                                aria-label="Upload play save"
                                className="text-xs"
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = "";
                                    if (!file) return;
                                    void file.text().then(
                                        (text) => {
                                            if (!mountedRef.current) return;
                                            setSaveText(text);
                                            return applyReadSave(text);
                                        },
                                        (error) => {
                                            if (!mountedRef.current) return;
                                            setSaveProblem(error instanceof Error ? error.message : String(error));
                                        },
                                    );
                                }}
                            />
                            {activeSave && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 text-xs"
                                    onClick={() => {
                                        if (saveFileInputRef.current) saveFileInputRef.current.value = "";
                                        setSaveText("");
                                        setSaves([]);
                                        setSaveIndex(0);
                                        setSaveProblem(null);
                                    }}
                                >
                                    Clear save
                                </Button>
                            )}
                        </div>
                        <Textarea
                            aria-label="Paste play save JSON"
                            rows={2}
                            placeholder='Paste a Punland save (punland.save.v1) or "Download my data" JSON…'
                            value={saveText}
                            onChange={(e) => {
                                setSaveText(e.target.value);
                                setSaveProblem(null);
                            }}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-xs"
                                onClick={() => void applyReadSave(saveText)}
                            >
                                Load save
                            </Button>
                            {saves.length > 1 && (
                                <select
                                    aria-label="Pick a save"
                                    className="h-7 rounded-md border border-border bg-surface-raised px-2 text-xs text-text-primary"
                                    value={saveIndex}
                                    onChange={(e) => {
                                        const idx = Number(e.target.value);
                                        setSaveIndex(idx);
                                        const picked = saves[idx]?.save;
                                        if (picked?.act && refs.acts.includes(picked.act)) {
                                            setAct(picked.act);
                                        }
                                    }}
                                >
                                    {saves.map((entry, idx) => (
                                        <option key={idx} value={idx}>
                                            {entry.label || `Save ${idx + 1}`}
                                        </option>
                                    ))}
                                </select>
                            )}
                        </div>
                        {saveProblem && (
                            <p role="alert" className="text-xs text-danger">
                                {saveProblem}
                            </p>
                        )}
                    </div>
                </details>
            </div>

            {problem && (
                <div role="alert" className="space-y-2 rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">
                    <p className="whitespace-pre-line">{problem}</p>
                    {workerFailed && (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            onClick={() => void (loaded ? renderWithLoaded(loaded, true) : runPreview(true))}
                        >
                            Retry
                        </Button>
                    )}
                </div>
            )}

            {unknownEntries.length > 0 && (
                <div role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
                    Backend did not recognise some plan ids:{" "}
                    {unknownEntries.map(([field, ids]) => `${field}: ${ids.join(", ")}`).join("; ")}
                </div>
            )}

            {result && (
                <div className="space-y-3 pt-1" data-testid="prompt-preview-result">
                    {deals.length > 0 && (
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs" aria-label="Deal states in this preview">
                                <thead>
                                    <tr>
                                        <th scope="col" className="p-1 text-left font-medium text-text-muted">Deal</th>
                                        <th scope="col" className="p-1 text-left font-medium text-text-muted">State</th>
                                        <th scope="col" className="p-1 text-left font-medium text-text-muted">What this deal adds</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {deals.map((deal) => {
                                        const added = result.dealLines[deal.id] ?? [];
                                        return (
                                            <tr key={deal.id} className="border-t border-border align-top">
                                                <th scope="row" className="p-1 text-left font-medium">{deal.id}</th>
                                                <td className="p-1 font-mono">{deal.state}</td>
                                                <td className="p-1">
                                                    {added.length > 0 ? (
                                                        <ul className="space-y-0.5">
                                                            {added.map((line, i) => (
                                                                <li key={i} className="whitespace-pre-wrap">{line}</li>
                                                            ))}
                                                        </ul>
                                                    ) : (
                                                        <span className="text-text-muted">–</span>
                                                    )}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}

                    <div className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-text-muted">Offered tools:</span>
                            <span className="font-mono" data-testid="prompt-preview-offered">
                                {result.offered.length > 0 ? result.offered.join(", ") : "None"}
                            </span>
                            {result.done && <span className="tag-pill text-accent">Done</span>}
                        </div>
                        {result.tools.length > 0 && (
                            <details className="rounded-md border border-border p-2">
                                <summary className="cursor-pointer text-text-secondary">Tool definition</summary>
                                <pre className="mt-2 overflow-x-auto text-[11px] leading-relaxed">
                                    {JSON.stringify(result.tools, null, 2)}
                                </pre>
                            </details>
                        )}
                    </div>

                    <div className="space-y-2 text-xs">
                        <div>
                            <span className="mb-1 block font-medium text-text-muted">System prompt</span>
                            <pre
                                className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border bg-surface-raised p-2.5 text-[11px] leading-relaxed"
                                data-testid="prompt-preview-system"
                            >
                                {result.system}
                            </pre>
                        </div>
                        {result.reply && (
                            <div>
                                <span className="mb-1 block font-medium text-text-muted">User turn</span>
                                <pre className="whitespace-pre-wrap rounded-md border border-border bg-surface-raised p-2.5 text-[11px] leading-relaxed">
                                    {result.reply}
                                </pre>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </section>
    );
}
