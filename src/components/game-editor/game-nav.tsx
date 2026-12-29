"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Gamepad2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { editorHref } from "@/lib/game/editor-href";
import { jumpEntries, searchJump, type JumpEntry } from "@/lib/game/jump";
import type { PlayStart } from "@/lib/game/play";
import { cn } from "@/lib/utils";
import { apiPath } from "@/lib/api-path";
import { GAME_OBJECT_KINDS, type GameObjectKind } from "@/schemas/game-objects";
import { GAME_SCREENS, screenHref, type GameScreenKey } from "./game-screens";
import { PlayOutcome, usePlayInGame } from "./play-in-game";

/**
 * The bar of a game's screens (issue 1817), on every game screen: each screen the landing has a
 * tile for, the current one marked, and the jump box.
 */
export function GameNav({ projectId, current, shortcut = true, className }: { projectId: string; current: GameScreenKey; shortcut?: boolean; className?: string }) {
    return (
        <div className={cn("flex items-center gap-2 border-b border-border bg-surface-raised px-2 flex-shrink-0", className)}>
            <nav aria-label="Game screens" className="min-w-0 flex-1 overflow-x-auto">
                <ul className="flex items-center gap-0.5 py-1">
                    {GAME_SCREENS.map((screen) => {
                        const Icon = screen.icon;
                        const here = screen.key === current;
                        return (
                            <li key={screen.key} className="flex-shrink-0">
                                <Link
                                    href={screenHref(projectId, screen)}
                                    aria-current={here ? "page" : undefined}
                                    className={cn(
                                        "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs whitespace-nowrap transition-colors",
                                        here ? "bg-accent/10 font-medium text-accent" : "text-text-muted hover:bg-surface hover:text-text-primary",
                                    )}
                                >
                                    <Icon className="h-3.5 w-3.5" aria-hidden />
                                    {screen.name}
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            </nav>
            <GameJump projectId={projectId} shortcut={shortcut} className="flex-shrink-0" />
        </div>
    );
}

/** What the jump box lists: a screen, or something of the game, with where it opens. */
interface JumpItem {
    key: string;
    name: string;
    what: string;
    id?: string;
    href: string;
    play?: PlayStart;
}

type Loaded = { state: "idle" } | { state: "loading" } | { state: "loaded"; entries: JumpEntry[] } | { state: "failed" };

/** Every kind's objects, from the game objects API; a kind that fails to load is left out. */
async function loadEntries(projectId: string): Promise<JumpEntry[] | null> {
    let failed = 0;
    const lists = await Promise.all(
        GAME_OBJECT_KINDS.map(async (kind) => {
            try {
                const res = await fetch(apiPath`/api/projects/${projectId}/game/objects?kind=${kind}`);
                if (!res?.ok) throw new Error();
                const body = (await res.json()) as { objects?: unknown };
                return [kind, Array.isArray(body?.objects) ? body.objects : []] as const;
            } catch {
                failed += 1;
                return [kind, []] as const;
            }
        }),
    );
    if (failed === lists.length) return null;
    return jumpEntries(Object.fromEntries(lists) as Partial<Record<GameObjectKind, { id: string }[]>>);
}

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * The jump box (issue 1817): Cmd/Ctrl+K, or its button, opens a search of everything in the game
 * (every game object, room hotspot, cutscene and act goal) by name and id; Enter opens the
 * highlighted one's editor, and Shift+Enter plays the game from a highlighted room.
 */
export function GameJump({ projectId, shortcut = true, className }: { projectId: string; shortcut?: boolean; className?: string }) {
    const [open, setOpen] = useState(false);
    const [loaded, setLoaded] = useState<Loaded>({ state: "idle" });
    const [mac, setMac] = useState(false);
    useEffect(() => setMac(isMac()), []);

    useEffect(() => {
        if (!shortcut) return;
        const onKey = (e: globalThis.KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
                e.preventDefault();
                setOpen((o) => !o);
            }
        };
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [shortcut]);

    // Loaded afresh each time the box opens, so what was just added is there; the last list shows meanwhile.
    useEffect(() => {
        if (!open) return;
        let live = true;
        setLoaded((l) => (l.state === "loaded" ? l : { state: "loading" }));
        loadEntries(projectId).then((entries) => {
            if (live) setLoaded((l) => (entries ? { state: "loaded", entries } : l.state === "loaded" ? l : { state: "failed" }));
        });
        return () => {
            live = false;
        };
    }, [open, projectId]);

    return (
        <>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className={cn("h-7 gap-1.5 px-2 text-xs text-text-muted", className)}
                onClick={() => setOpen(true)}
                aria-label="Jump to…"
                aria-keyshortcuts={shortcut ? "Control+K Meta+K" : undefined}
                title={shortcut ? `Jump to anything in the game (${mac ? "⌘K" : "Ctrl+K"})` : "Jump to anything in the game"}
            >
                <Search className="h-3.5 w-3.5" aria-hidden />
                <span className="hidden sm:inline">Jump to…</span>
                {shortcut && <kbd className="hidden rounded border border-border px-1 font-sans text-[10px] sm:inline">{mac ? "⌘K" : "Ctrl K"}</kbd>}
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                {open && <JumpBox projectId={projectId} loaded={loaded} onDone={() => setOpen(false)} />}
            </Dialog>
        </>
    );
}

function JumpBox({ projectId, loaded, onDone }: { projectId: string; loaded: Loaded; onDone: () => void }) {
    const router = useRouter();
    const { play, state: playState } = usePlayInGame(projectId);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const listRef = useRef<HTMLUListElement>(null);
    const ids = useId();

    const items = useMemo<JumpItem[]>(() => {
        const q = query.trim().toLowerCase();
        const screens: JumpItem[] = GAME_SCREENS.filter((s) => !q || s.name.toLowerCase().includes(q)).map((s) => ({
            key: `screen:${s.key}`,
            name: s.name,
            what: "Screen",
            href: screenHref(projectId, s),
        }));
        const found: JumpItem[] =
            loaded.state === "loaded"
                ? searchJump(loaded.entries, q).map((e) => ({ key: e.key, name: e.name, what: e.what, id: e.id, href: editorHref(projectId, e.target), play: e.play }))
                : [];
        return [...found, ...screens];
    }, [loaded, projectId, query]);

    const shown = Math.min(active, Math.max(items.length - 1, 0));
    const current = items[shown];
    const optionId = (i: number) => `${ids}-option-${i}`;

    useEffect(() => {
        listRef.current?.querySelector(`[data-index="${shown}"]`)?.scrollIntoView?.({ block: "nearest" });
    }, [shown]);

    const go = useCallback(
        (item: JumpItem | undefined) => {
            if (!item) return;
            onDone();
            router.push(item.href);
        },
        [onDone, router],
    );
    const playFrom = (item: JumpItem | undefined) => {
        const start = item?.play;
        if (start) void play(async () => ({ start }));
    };

    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        const last = items.length - 1;
        switch (e.key) {
            case "ArrowDown":
                e.preventDefault();
                setActive(shown >= last ? 0 : shown + 1);
                break;
            case "ArrowUp":
                e.preventDefault();
                setActive(shown <= 0 ? last : shown - 1);
                break;
            case "Home":
            case "End":
                if (!e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                setActive(e.key === "Home" ? 0 : last);
                break;
            case "Enter":
                e.preventDefault();
                if (e.shiftKey) playFrom(current);
                else go(current);
                break;
        }
    };

    const status =
        loaded.state === "loading" || loaded.state === "idle"
            ? "Loading the game…"
            : loaded.state === "failed"
              ? "Could not load the game: only its screens are listed."
              : query.trim() && items.length === 0
                ? "Nothing in the game matches."
                : null;

    return (
        <DialogContent className="top-[15%] translate-y-0 gap-3 p-4 data-[state=open]:slide-in-from-top-[10%] data-[state=closed]:slide-out-to-top-[10%] sm:max-w-xl">
            <DialogHeader>
                <DialogTitle className="text-sm">Jump to</DialogTitle>
                <DialogDescription className="text-xs">
                    Any object, room, hotspot, cutscene or goal, by name or id. Enter opens it; Shift+Enter plays the game from a room.
                </DialogDescription>
            </DialogHeader>
            <input
                role="combobox"
                aria-label="Search the game"
                aria-expanded
                aria-controls={`${ids}-list`}
                aria-autocomplete="list"
                aria-activedescendant={current ? optionId(shown) : undefined}
                value={query}
                onChange={(e) => {
                    setQuery(e.target.value);
                    setActive(0);
                }}
                onKeyDown={onKeyDown}
                placeholder="Search by name or id"
                autoFocus
                className="h-9 w-full rounded-md border border-border bg-surface px-3 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-accent/50"
            />
            <ul id={`${ids}-list`} ref={listRef} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-y-auto">
                {items.map((item, i) => (
                    <li
                        key={item.key}
                        id={optionId(i)}
                        data-index={i}
                        role="option"
                        aria-selected={i === shown}
                        onMouseMove={() => i !== shown && setActive(i)}
                        onClick={() => go(item)}
                        className={cn("flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-1.5 text-sm", i === shown ? "bg-accent/10 text-text-primary" : "text-text-secondary")}
                    >
                        <span className="min-w-0 flex-1 truncate">
                            {item.name}
                            {item.id && item.id !== item.name && <span className="ml-2 text-xs text-text-muted">{item.id}</span>}
                        </span>
                        <span className="flex-shrink-0 truncate text-xs text-text-muted max-w-[45%]">{item.what}</span>
                    </li>
                ))}
            </ul>
            {status && (
                <p role="status" className="text-xs text-text-muted">
                    {status}
                </p>
            )}
            {(current?.play || playState.state !== "idle") && (
                <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
                    {current?.play && (
                        <>
                            <Button type="button" variant="outline" size="sm" className="gap-1.5" disabled={playState.state === "opening"} onClick={() => playFrom(current)}>
                                <Gamepad2 className="h-4 w-4" aria-hidden />
                                {playState.state === "opening" ? "Opening the game…" : `Play from ${current.name}`}
                            </Button>
                            <span className="text-xs text-text-muted">Shift+Enter</span>
                        </>
                    )}
                    <PlayOutcome state={playState} />
                </div>
            )}
        </DialogContent>
    );
}
