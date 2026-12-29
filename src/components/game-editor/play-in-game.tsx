"use client";

import { useCallback, useState } from "react";
import { Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import { playLink, type PlayStart } from "@/lib/game/play";
import { apiPath } from "@/lib/api-path";

export type PlayState = { state: "idle" } | { state: "opening" } | { state: "blocked"; url: string } | { state: "failed"; reason: string };

/** What an editor does before a play: saves its pending edit, then says where to start, or why it can't. */
export type PreparePlay = () => Promise<{ start: PlayStart } | { problem: string }>;

/**
 * Plays the game as saved, from where `prepare` says, on Punland's dev site: the editor saves
 * first, the export is checked (a game Annie refuses to export can't play), and the dev site opens
 * there, reading the saved game itself. The tab opens on the call, before the awaits, so the
 * browser doesn't block it as a popup: call `play` straight from a click or a key press.
 */
export function usePlayInGame(projectId: string): { play: (prepare: PreparePlay) => Promise<void>; state: PlayState } {
    const [state, setState] = useState<PlayState>({ state: "idle" });
    const play = useCallback(
        async (prepare: PreparePlay) => {
            const tab = window.open("", "_blank");
            setState({ state: "opening" });
            const fail = (reason: string) => {
                tab?.close();
                setState({ state: "failed", reason });
            };
            const prepared = await prepare().catch((e: Error) => ({ problem: e.message }));
            if ("problem" in prepared) return fail(prepared.problem);
            const res = await fetch(apiPath`/api/projects/${projectId}/game/export`).catch(() => null);
            if (!res) return fail("could not reach the server");
            if (!res.ok) return fail(await errorMessage(res, `the export failed (${res.status})`));
            const url = playLink(projectId, prepared.start);
            if (!tab) return setState({ state: "blocked", url });
            tab.opener = null;
            tab.location.href = url;
            setState({ state: "idle" });
        },
        [projectId],
    );
    return { play, state };
}

/** What a play came to, when there is anything to say: why it can't play, or a link when the browser blocked the tab. */
export function PlayOutcome({ state }: { state: PlayState }) {
    if (state.state === "failed") return <span role="alert" className="whitespace-pre-line text-xs text-danger">Can&apos;t play: {state.reason}</span>;
    if (state.state === "blocked") {
        return (
            <span className="text-xs text-text-muted">
                The browser blocked the new tab. <a href={state.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">Open the game</a>
            </span>
        );
    }
    return null;
}

/** A button that plays the game from where the editor says (usePlayInGame). */
export function PlayInGameButton({ projectId, label, prepare, className, hint }: { projectId: string; label: string; prepare: PreparePlay; className?: string; hint?: string }) {
    const { play, state } = usePlayInGame(projectId);
    return (
        <span className={cn("inline-flex flex-col gap-1", className)}>
            <Button type="button" variant="outline" size="sm" disabled={state.state === "opening"} onClick={() => void play(prepare)} className="gap-1.5" title={hint}>
                <Gamepad2 className="h-4 w-4" />
                {state.state === "opening" ? "Opening the game…" : label}
            </Button>
            <PlayOutcome state={state} />
        </span>
    );
}
