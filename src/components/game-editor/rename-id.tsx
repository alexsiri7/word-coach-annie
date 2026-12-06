"use client";

import { useState } from "react";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { idProblem } from "@/schemas/game-objects";

/**
 * An object's id, with a "Rename id" action: the new id replaces the old everywhere the game names
 * it (game-world-model, "Renaming an id"). `onRename` answers null once renamed, or why it was not.
 */
export function RenameId({ id, noun, onRename }: { id: string; noun: string; onRename: (newId: string) => Promise<string | null> }) {
    const [editing, setEditing] = useState(false);
    const [text, setText] = useState(id);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    if (!editing) {
        return (
            <>
                <code className="text-sm">{id}</code>
                <Button variant="ghost" size="sm" className="h-7 px-2 text-text-muted" aria-label={`Rename the id of ${noun} ${id}`} title="Rename id" onClick={() => { setText(id); setError(null); setEditing(true); }}>
                    <Pencil className="h-3.5 w-3.5 sm:mr-1" />
                    <span className="hidden sm:inline">Rename id</span>
                </Button>
            </>
        );
    }

    const submit = async () => {
        const next = text.trim();
        if (next === id) return setEditing(false);
        const problem = idProblem(next);
        if (problem) return setError(problem);
        setBusy(true);
        const refused = await onRename(next);
        setBusy(false);
        if (refused) setError(refused);
        else setEditing(false);
    };

    return (
        <form className="flex flex-wrap items-start gap-1" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <div>
                <Input
                    autoFocus
                    aria-label={`New id for ${noun} ${id}`}
                    className="h-7 w-48 font-mono text-sm"
                    value={text}
                    aria-invalid={error !== null || undefined}
                    onChange={(e) => { setText(e.target.value); setError(null); }}
                    onKeyDown={(e) => { if (e.key === "Escape") setEditing(false); }}
                />
                {error && <p role="alert" className="mt-1 max-w-xs text-xs text-danger">{error}</p>}
            </div>
            <Button type="submit" size="sm" className="h-7" disabled={busy || text.trim() === ""}>{busy ? "Renaming…" : "Rename"}</Button>
            <Button type="button" variant="ghost" size="sm" className="h-7" disabled={busy} onClick={() => setEditing(false)}>Cancel</Button>
            <p className="basis-full text-[11px] text-text-muted">Every rule, exit and link that names it is changed too.</p>
        </form>
    );
}
