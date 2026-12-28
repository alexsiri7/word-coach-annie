"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { apiPath } from "@/lib/api-path";
import { cn } from "@/lib/utils";

/** A report as the list sends it (GameReportsController.list). */
export interface ReportSummary {
    id: string;
    text: string;
    where: string;
    hasScreenshot: boolean;
    status: "open" | "done";
    note: string;
    createdAt: string;
}

type Filter = "open" | "done" | "all";
type Loaded = { state: "loading" } | { state: "failed"; message: string } | { state: "loaded"; reports: ReportSummary[] };

const WRITE_HEADERS = { "Content-Type": "application/json", "x-csrf-protection": "1" };

/**
 * The reports playtesters sent from Punland's dev site (#2005), newest first: what they wrote,
 * where they were and the screenshot. Marking one done keeps it, with a note of what was done.
 */
export function GameReports({ projectId }: { projectId: string }) {
    const [filter, setFilter] = useState<Filter>("open");
    const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        let live = true;
        const query = filter === "all" ? "" : `?status=${filter}`;
        fetch(apiPath`/api/projects/${projectId}/game/reports` + query)
            .then(async (res) => {
                const body = (await res.json().catch(() => null)) as { reports?: ReportSummary[]; error?: string } | null;
                if (!res.ok || !Array.isArray(body?.reports)) throw new Error(body?.error ?? `Annie answered ${res.status}`);
                return body.reports;
            })
            .then(
                (reports) => live && setLoaded({ state: "loaded", reports }),
                (e: Error) => live && setLoaded({ state: "failed", message: e.message }),
            );
        return () => {
            live = false;
        };
    }, [projectId, filter, attempt]);

    const changed = useCallback((report: ReportSummary) => {
        setLoaded((l) => (l.state === "loaded" ? { ...l, reports: l.reports.map((r) => (r.id === report.id ? { ...r, ...report } : r)) } : l));
    }, []);

    return (
        <div className="mx-auto max-w-5xl space-y-4 p-6">
            <div className="flex items-center gap-2" role="group" aria-label="Show">
                {(["open", "done", "all"] as const).map((f) => (
                    <Button key={f} type="button" size="sm" variant={f === filter ? "default" : "outline"} aria-pressed={f === filter} onClick={() => setFilter(f)}>
                        {f === "open" ? "Open" : f === "done" ? "Done" : "All"}
                    </Button>
                ))}
                <p className="ml-auto text-xs text-text-muted">Sent with the Report button on Punland&apos;s dev site.</p>
            </div>
            {loaded.state === "loading" && <p className="text-sm text-text-muted">Loading reports…</p>}
            {loaded.state === "failed" && (
                <p role="alert" className="text-sm text-red-500">
                    Could not load the reports: {loaded.message}{" "}
                    <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>
                        Try again
                    </button>
                </p>
            )}
            {loaded.state === "loaded" && loaded.reports.length === 0 && (
                <p className="text-sm text-text-muted">{filter === "open" ? "No open reports." : "No reports."}</p>
            )}
            {loaded.state === "loaded" && (
                <ul className="space-y-4">
                    {loaded.reports.map((report) => (
                        <ReportCard key={report.id} report={report} onChange={changed} />
                    ))}
                </ul>
            )}
        </div>
    );
}

function ReportCard({ report, onChange }: { report: ReportSummary; onChange: (r: ReportSummary) => void }) {
    const [note, setNote] = useState(report.note);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [details, setDetails] = useState<string | null>(null);

    const save = async (status: "open" | "done") => {
        setSaving(true);
        setError(null);
        try {
            const res = await fetch(apiPath`/api/game-reports/${report.id}`, { method: "PATCH", headers: WRITE_HEADERS, body: JSON.stringify({ status, note }) });
            const body = (await res.json().catch(() => null)) as { report?: ReportSummary; error?: string } | null;
            if (!res.ok || !body?.report) throw new Error(body?.error ?? `Annie answered ${res.status}`);
            onChange({ ...report, status: body.report.status, note: body.report.note });
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const showDetails = async () => {
        if (details !== null) return setDetails(null);
        const res = await fetch(apiPath`/api/game-reports/${report.id}`).catch(() => null);
        const body = (await res?.json().catch(() => null)) as { report?: { context?: unknown } } | null;
        setDetails(JSON.stringify(body?.report?.context ?? "Could not load the details", null, 2));
    };

    const when = new Date(report.createdAt);
    return (
        <li className={cn("rounded-xl border border-border bg-surface-raised p-4", report.status === "done" && "opacity-70")} data-testid="game-report">
            <div className="flex flex-col gap-4 md:flex-row">
                {report.hasScreenshot && (
                    <a href={apiPath`/api/game-reports/${report.id}/file`} target="_blank" rel="noreferrer" className="md:w-1/2 flex-shrink-0">
                        <img src={apiPath`/api/game-reports/${report.id}/file`} alt="The game when it was reported" className="w-full rounded-md border border-border" loading="lazy" />
                    </a>
                )}
                <div className="min-w-0 flex-1 space-y-2">
                    <p className="text-xs text-text-muted">
                        <time dateTime={report.createdAt}>{when.toLocaleString()}</time>
                        {report.where && ` · ${report.where}`}
                        {report.status === "done" && " · done"}
                    </p>
                    <p className="whitespace-pre-wrap text-sm">{report.text || <span className="text-text-muted">(no words, just the screenshot)</span>}</p>
                    <label className="block text-xs text-text-muted">
                        Note
                        <textarea
                            value={note}
                            onChange={(e) => setNote(e.target.value)}
                            rows={2}
                            placeholder="What was done about it"
                            className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-text-primary"
                        />
                    </label>
                    <div className="flex flex-wrap items-center gap-2">
                        {report.status === "open" ? (
                            <Button type="button" size="sm" disabled={saving} onClick={() => void save("done")}>
                                Mark done
                            </Button>
                        ) : (
                            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save("open")}>
                                Open again
                            </Button>
                        )}
                        {note !== report.note && (
                            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => void save(report.status)}>
                                Save note
                            </Button>
                        )}
                        <Button type="button" size="sm" variant="ghost" onClick={() => void showDetails()} aria-expanded={details !== null}>
                            {details === null ? "Details" : "Hide details"}
                        </Button>
                        {error && <span role="alert" className="text-xs text-red-500">{error}</span>}
                    </div>
                    {details !== null && <pre className="max-h-96 overflow-auto rounded-md bg-surface p-2 text-xs">{details}</pre>}
                </div>
            </div>
        </li>
    );
}
