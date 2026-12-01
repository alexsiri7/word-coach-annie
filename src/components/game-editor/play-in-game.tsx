"use client";

import { useState } from "react";
import { Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import type { Bundle } from "@/lib/game/export";
import { playLink, type PlayStart } from "@/lib/game/play";

type PlayState = { state: "idle" } | { state: "opening" } | { state: "blocked"; url: string } | { state: "failed"; reason: string };

/** What an editor does before a play: saves its pending edit, then says where to start, or why it can't. */
export type PreparePlay = () => Promise<{ start: PlayStart } | { problem: string }>;

/**
 * Plays the game from the draft as it stands, from where the editor says (Punland's "Playing a
 * draft"): the editor saves first, the game is exported, and the game opens on a link that carries
 * the draft. The tab opens on the click, before the awaits, so the browser doesn't block it as a popup.
 */
export function PlayInGameButton({ projectId, label, prepare, className, hint }: { projectId: string; label: string; prepare: PreparePlay; className?: string; hint?: string }) {
    const [play, setPlay] = useState<PlayState>({ state: "idle" });

    const run = async () => {
        const tab = window.open("", "_blank");
        setPlay({ state: "opening" });
        const fail = (reason: string) => {
            tab?.close();
            setPlay({ state: "failed", reason });
        };
        const prepared = await prepare().catch((e: Error) => ({ problem: e.message }));
        if ("problem" in prepared) return fail(prepared.problem);
        const res = await fetch(`/api/projects/${projectId}/game/export`).catch(() => null);
        if (!res) return fail("could not reach the server");
        if (!res.ok) return fail(await errorMessage(res, `the export failed (${res.status})`));
        const url = await playLink((await res.json()) as Bundle, prepared.start);
        if (!tab) return setPlay({ state: "blocked", url });
        tab.opener = null;
        tab.location.href = url;
        setPlay({ state: "idle" });
    };

    return (
        <span className={cn("inline-flex flex-col gap-1", className)}>
            <Button type="button" variant="outline" size="sm" disabled={play.state === "opening"} onClick={() => void run()} className="gap-1.5" title={hint}>
                <Gamepad2 className="h-4 w-4" />
                {play.state === "opening" ? "Opening the game…" : label}
            </Button>
            {play.state === "failed" && <span role="alert" className="whitespace-pre-line text-xs text-danger">Can&apos;t play: {play.reason}</span>}
            {play.state === "blocked" && (
                <span className="text-xs text-text-muted">
                    The browser blocked the new tab. <a href={play.url} target="_blank" rel="noopener noreferrer" className="text-accent underline">Open the game</a>
                </span>
            )}
        </span>
    );
}
