"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Layers, Tag, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ACT_FILTER_KEY_PREFIX } from "@/lib/constants";
import { showsUnder, tagKey } from "@/lib/game/act-tags";
import { errorMessage } from "@/lib/response-error";
import { cn } from "@/lib/utils";
import { apiPath } from "@/lib/api-path";

/**
 * The act filter of a game's lists (openspec/specs/game-act-filter): one act picked for the
 * project, remembered in this browser, filters the Game objects editor, Rooms, Conversations,
 * Cutscenes and Puzzles; an object shows under the acts it is tagged with, and an untagged one
 * under every act.
 */

type ActTags = { acts: { id: string; name: string }[]; tags: Record<string, string[]> };

const storageKey = (projectId: string) => `${ACT_FILTER_KEY_PREFIX}${projectId}`;

function readPicked(projectId: string): string | null {
    try {
        return localStorage.getItem(storageKey(projectId));
    } catch {
        return null;
    }
}

function writePicked(projectId: string, act: string | null) {
    try {
        if (act === null) localStorage.removeItem(storageKey(projectId));
        else localStorage.setItem(storageKey(projectId), act);
    } catch {
        // A browser that refuses storage keeps the pick for this page only.
    }
}

const WRITE_HEADERS = { "Content-Type": "application/json", "x-csrf-protection": "1" };

export interface ActFilter {
    acts: ActTags["acts"];
    /** The act picked, or null for every act. */
    picked: string | null;
    pick: (act: string | null) => void;
    tagsOf: (kind: string, id: string) => string[];
    /** Whether the object shows under the act picked. */
    shows: (kind: string, id: string) => boolean;
    setTags: (kind: string, id: string, acts: string[]) => Promise<void>;
    /** Tags the untagged objects from the rules; resolves to how many it tagged. */
    fill: () => Promise<number>;
    /** Loads the acts and tags again, as a rename of an id changes them. */
    reload?: () => void;
    error: string | null;
}

export function useActFilter(projectId: string): ActFilter {
    const [data, setData] = useState<ActTags>({ acts: [], tags: {} });
    const [picked, setPicked] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loads, setLoads] = useState(0);

    useEffect(() => {
        let cancelled = false;
        fetch(apiPath`/api/projects/${projectId}/game/acts`)
            .then(async (res) => {
                if (!res.ok) throw new Error(await errorMessage(res, "Could not load the act tags"));
                return (await res.json()) as ActTags;
            })
            .then(({ acts, tags }) => {
                if (cancelled) return;
                const loaded = { acts: Array.isArray(acts) ? acts : [], tags: tags ?? {} };
                setData(loaded);
                const stored = readPicked(projectId);
                // An act since deleted leaves every act showing.
                setPicked(stored !== null && loaded.acts.some((a) => a.id === stored) ? stored : null);
            })
            .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
        return () => { cancelled = true; };
    }, [projectId, loads]);
    const reload = useCallback(() => setLoads((n) => n + 1), []);

    const pick = useCallback((act: string | null) => {
        setPicked(act);
        writePicked(projectId, act);
    }, [projectId]);

    const tagsOf = useCallback((kind: string, id: string) => data.tags[tagKey(kind, id)] ?? [], [data]);
    const shows = useCallback((kind: string, id: string) => showsUnder(data.tags[tagKey(kind, id)], picked), [data, picked]);

    const setTags = useCallback(async (kind: string, id: string, acts: string[]) => {
        setError(null);
        const res = await fetch(apiPath`/api/projects/${projectId}/game/acts/${kind}/${id}`, {
            method: "PUT",
            headers: WRITE_HEADERS,
            body: JSON.stringify({ acts }),
        }).catch(() => null);
        if (!res?.ok) return setError(res ? await errorMessage(res, "Could not save the acts") : "Could not reach the server");
        setData((await res.json()) as ActTags);
    }, [projectId]);

    const fill = useCallback(async () => {
        setError(null);
        const res = await fetch(apiPath`/api/projects/${projectId}/game/acts`, { method: "POST", headers: WRITE_HEADERS }).catch(() => null);
        if (!res?.ok) {
            setError(res ? await errorMessage(res, "Could not tag the objects") : "Could not reach the server");
            return 0;
        }
        const { filled, ...tags } = (await res.json()) as ActTags & { filled: number };
        setData(tags);
        return filled;
    }, [projectId]);

    return { acts: data.acts, picked, pick, tagsOf, shows, setTags, fill, reload, error };
}

const actName = (filter: ActFilter, id: string) => filter.acts.find((a) => a.id === id)?.name ?? id;

/** The act picker of a list's header: every act, or one; and the one-time fill of the tags from the rules. */
export function ActPicker({ filter, className }: { filter: ActFilter; className?: string }) {
    const [open, setOpen] = useState(false);
    const [filled, setFilled] = useState<number | null>(null);
    const [filling, setFilling] = useState(false);
    if (filter.acts.length === 0) return null;
    const label = filter.picked === null ? "All acts" : actName(filter, filter.picked);
    return (
        <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setFilled(null); }}>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    size="sm"
                    className={cn("h-8 gap-1.5 max-w-[12rem]", filter.picked !== null && "border-accent text-accent", className)}
                    aria-label={`Act filter: ${label}`}
                >
                    <Layers className="h-4 w-4 flex-shrink-0" />
                    <span className="hidden sm:inline truncate">{label}</span>
                </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 p-2">
                <p className="px-2 pb-1 text-xs text-text-muted">Show what belongs to</p>
                <ul role="listbox" aria-label="Acts" className="space-y-0.5">
                    {[{ id: null, name: "All acts" }, ...filter.acts].map((act) => (
                        <li key={act.id ?? ""}>
                            <button
                                type="button"
                                role="option"
                                aria-selected={filter.picked === act.id}
                                onClick={() => { filter.pick(act.id); setOpen(false); }}
                                className={cn(
                                    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm",
                                    filter.picked === act.id ? "bg-accent/10 text-accent" : "hover:bg-surface-sunken",
                                )}
                            >
                                <Check className={cn("h-3.5 w-3.5 flex-shrink-0", filter.picked !== act.id && "invisible")} />
                                <span className="truncate">{act.name}</span>
                            </button>
                        </li>
                    ))}
                </ul>
                <div className="mt-2 border-t border-border pt-2 px-2 space-y-1">
                    <p className="text-[11px] text-text-muted">Untagged things show under every act.</p>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 w-full justify-start gap-1.5 px-1 text-xs"
                        disabled={filling}
                        onClick={async () => { setFilling(true); setFilled(await filter.fill()); setFilling(false); }}
                    >
                        <Wand2 className="h-3.5 w-3.5" />
                        Tag untagged things from the rules
                    </Button>
                    {filled !== null && <p role="status" className="text-[11px] text-text-muted">{filled === 0 ? "The rules tie nothing untagged to an act." : `Tagged ${filled} ${filled === 1 ? "thing" : "things"}.`}</p>}
                    {filter.error && <p role="alert" className="text-[11px] text-danger">{filter.error}</p>}
                </div>
            </PopoverContent>
        </Popover>
    );
}

/** One object's acts: the chips it is tagged with, and a popover to change them. */
export function ActTagsEditor({ filter, kind, id, className }: { filter: ActFilter; kind: string; id: string; className?: string }) {
    if (filter.acts.length === 0) return null;
    const tags = filter.tagsOf(kind, id);
    const toggle = (act: string) => void filter.setTags(kind, id, tags.includes(act) ? tags.filter((a) => a !== act) : [...tags, act]);
    return (
        <Popover>
            <PopoverTrigger asChild>
                <button
                    type="button"
                    aria-label={`Acts of ${id}: ${tags.length === 0 ? "every act" : tags.map((a) => actName(filter, a)).join(", ")}`}
                    className={cn("inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] text-text-muted hover:border-accent hover:text-accent", className)}
                >
                    <Tag className="h-3 w-3 flex-shrink-0" />
                    <span className="truncate">{tags.length === 0 ? "Every act" : tags.map((a) => actName(filter, a)).join(", ")}</span>
                </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 p-2">
                <p className="px-2 pb-1 text-xs text-text-muted">Belongs to</p>
                <ul className="space-y-0.5">
                    {filter.acts.map((act) => (
                        <li key={act.id}>
                            <label className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-surface-sunken cursor-pointer">
                                <input type="checkbox" checked={tags.includes(act.id)} onChange={() => toggle(act.id)} />
                                <span className="truncate">{act.name}</span>
                            </label>
                        </li>
                    ))}
                </ul>
                <p className="px-2 pt-1 text-[11px] text-text-muted">None ticked: it shows under every act.</p>
                {filter.error && <p role="alert" className="px-2 pt-1 text-[11px] text-danger">{filter.error}</p>}
            </PopoverContent>
        </Popover>
    );
}
