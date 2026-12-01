"use client";

import { useState } from "react";
import { Gamepad2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/response-error";
import type { Bundle } from "@/lib/game/export";
import { draftFiles, draftLink, roomOfCharacter, type DraftStart } from "@/lib/game/play";
import { Refusal } from "./export-game-button";

/** Where a Play starts: a room, one of its opening cutscenes (an index into its onStart), or a conversation. */
export type PlayAt = { room: string; cutscene?: number } | { conversation: string };

async function startOf(projectId: string, at: PlayAt, files: Record<string, unknown>): Promise<DraftStart | string> {
    if (!("conversation" in at)) return at;
    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=conversation`);
    if (!res.ok) return errorMessage(res, "Could not load the conversation");
    const { objects } = (await res.json()) as { objects: { id: string; character: string }[] };
    const character = objects.find((c) => c.id === at.conversation)?.character;
    if (!character) return `There is no conversation "${at.conversation}"`;
    const room = roomOfCharacter(files, character);
    return room ? { room, talk: character } : `Character "${character}" stands in no room, so its conversation cannot be played`;
}

/**
 * Opens the game in a new tab on the draft as Annie holds it now, starting `at` a room, a cutscene
 * or a conversation. `beforePlay` saves edits still waiting to be saved. A refused export shows
 * why, as the Export button does; a draft the game refuses shows its problems in the game.
 */
export function PlayGameButton({ projectId, at, beforePlay, className }: { projectId: string; at: PlayAt; beforePlay?: () => Promise<void>; className?: string }) {
    const [opening, setOpening] = useState(false);
    const [refusal, setRefusal] = useState<string | null>(null);

    const play = async () => {
        // Opened now, while the click still allows a new tab, and pointed at the game once the link is made.
        const tab = window.open("about:blank", "_blank");
        if (!tab) return setRefusal("The browser blocked the new tab: allow pop-ups for Annie");
        tab.opener = null;
        setOpening(true);
        setRefusal(null);
        const refuse = (reason: string) => {
            tab.close();
            setRefusal(reason);
        };
        try {
            await beforePlay?.();
            const res = await fetch(`/api/projects/${projectId}/game/export`).catch(() => null);
            if (!res?.ok) return refuse(res ? await errorMessage(res, "Could not export the game") : "Could not reach the server");
            const files = draftFiles(((await res.json()) as Bundle).files);
            const start = await startOf(projectId, at, files);
            if (typeof start === "string") return refuse(start);
            tab.location.href = await draftLink(files, start);
        } finally {
            setOpening(false);
        }
    };

    return (
        <div className={cn("flex flex-col items-end", className)}>
            <Button variant="outline" size="sm" className="h-8" onClick={play} disabled={opening}>
                <Gamepad2 className="h-4 w-4 mr-1.5" />
                {opening ? "Opening…" : "Play in game"}
            </Button>
            {refusal && <Refusal reason={refusal} onDismiss={() => setRefusal(null)} />}
        </div>
    );
}
