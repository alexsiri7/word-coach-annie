"use client";

import { createContext, useContext, type ReactNode } from "react";
import Link from "next/link";
import { SquareArrowOutUpRight } from "lucide-react";
import { editorHref, type EditorTarget } from "@/lib/game/editor-href";
import { cn } from "@/lib/utils";

/**
 * The game whose editors a link opens. Provided by each game editor; without it (a component on
 * its own, as in a unit test) references show no links.
 */
export const EditorLinkContext = createContext<string | null>(null);

export function EditorLinkProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
    return <EditorLinkContext.Provider value={projectId}>{children}</EditorLinkContext.Provider>;
}

/** The address of a target's editor in the current game, or null outside a game editor. */
export function useEditorHref(): ((target: EditorTarget) => string) | null {
    const projectId = useContext(EditorLinkContext);
    return projectId === null ? null : (target) => editorHref(projectId, target);
}

/** An "open" icon beside a reference, to the referenced object's editor. Nothing when there is no target. */
export function OpenLink({ target, label, className }: { target: EditorTarget | null; label: string; className?: string }) {
    const href = useEditorHref();
    if (!href || !target) return null;
    return (
        <Link href={href(target)} aria-label={label} title={label} className={cn("inline-flex p-0.5 text-text-muted hover:text-accent", className)}>
            <SquareArrowOutUpRight className="h-3 w-3" aria-hidden />
        </Link>
    );
}

/** A name that opens its object's editor; plain text outside a game editor. */
export function NameLink({ target, children, className }: { target: EditorTarget | null; children: ReactNode; className?: string }) {
    const href = useEditorHref();
    if (!href || !target) return <>{children}</>;
    return (
        <Link href={href(target)} className={cn("hover:underline", className)}>
            {children}
        </Link>
    );
}
