"use client";

import { useContext, useEffect, useState } from "react";
import Link from "next/link";
import { Clapperboard, Gamepad2, MessagesSquare } from "lucide-react";
import { editorHref, type EditorTarget } from "@/lib/game/editor-href";
import { cn } from "@/lib/utils";
import { EditorLinkContext } from "./editor-link";

/** The game's conversations, by the character they belong to; empty while loading or on a failure. */
export function useConversationsByCharacter(projectId: string | null): Map<string, string[]> {
    const [byCharacter, setByCharacter] = useState<Map<string, string[]>>(new Map());
    useEffect(() => {
        if (!projectId) return;
        let live = true;
        fetch(`/api/projects/${projectId}/game/objects?kind=conversation`)
            .then((res) => (res.ok ? (res.json() as Promise<{ objects?: { id: string; character: string }[] }>) : { objects: [] }))
            .then(
                ({ objects }) => {
                    if (!live) return;
                    const map = new Map<string, string[]>();
                    for (const c of objects ?? []) map.set(c.character, [...(map.get(c.character) ?? []), c.id]);
                    setByCharacter(map);
                },
                () => {},
            );
        return () => {
            live = false;
        };
    }, [projectId]);
    return byCharacter;
}

/**
 * Every page a character has (issue 1698): its game object, its conversations (the character sheet
 * the game's backend reads) and its cutscenes. `except` leaves out the page this is shown on.
 */
export function CharacterPages({ id, except, className }: { id: string; except?: "object" | "cutscene"; className?: string }) {
    const projectId = useContext(EditorLinkContext);
    const conversations = useConversationsByCharacter(projectId).get(id) ?? [];
    if (!projectId) return null;
    const pages: { label: string; target: EditorTarget; icon: typeof Gamepad2 }[] = [
        ...(except === "object" ? [] : [{ label: "Game object", target: { kind: "character", id } as EditorTarget, icon: Gamepad2 }]),
        ...conversations.map((c) => ({ label: conversations.length > 1 ? `Conversation ${c}` : "Conversation", target: { kind: "conversation", id: c } as EditorTarget, icon: MessagesSquare })),
        ...(except === "cutscene" ? [] : [{ label: "Cutscenes", target: { kind: "cutscene", owner: { kind: "character", id } } as EditorTarget, icon: Clapperboard }]),
    ];
    return (
        <nav aria-label={`${id}'s pages`} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs", className)}>
            {pages.map(({ label, target, icon: Icon }) => (
                <Link key={label} href={editorHref(projectId, target)} className="inline-flex items-center gap-1 text-accent hover:underline">
                    <Icon className="h-3 w-3" aria-hidden /> {label}
                </Link>
            ))}
        </nav>
    );
}
