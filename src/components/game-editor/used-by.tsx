"use client";

import { useMemo } from "react";
import { NameLink } from "@/components/game-editor/editor-link";
import { usesOf, type Use } from "@/lib/game/used-by";
import { cn } from "@/lib/utils";
import type { GameObjectEntry, GameObjectKind } from "@/schemas/game-objects";

/** A kind's name for one object of it, as a use names its owner. */
export const OBJECT_KIND_NAMES: Record<GameObjectKind, string> = {
    game: "Game", item: "Item", flag: "Flag", stat: "Stat", act: "Act", world: "World", room: "Room", puzzle: "Puzzle",
    character: "Character", conversation: "Conversation", question: "Question", knowledge: "Knowledge", ranking: "Ranking",
    watch: "Watch", instrument: "Instrument", weeks: "Weeks", object: "Prop", model: "Model", routine: "Routine", preset: "Preset",
};

/**
 * A game's objects as entries, from lists by kind as the game objects API reads them (which may
 * carry fields a read derives; the reference walk ignores them).
 */
export function gameEntriesOf(byKind: Partial<Record<GameObjectKind, readonly { id: string }[]>>): GameObjectEntry[] {
    return Object.entries(byKind).flatMap(([kind, list]) => (list ?? []).map((object) => ({ kind, object }) as unknown as GameObjectEntry));
}

function UseList({ uses, empty, label }: { uses: Use[]; empty: string; label: string }) {
    if (uses.length === 0) return <p className="text-xs text-text-muted">{empty}</p>;
    return (
        <ul aria-label={label} className="space-y-1">
            {uses.map((use, i) => (
                <li key={i} className="text-xs leading-snug">
                    <NameLink target={use.target} className="font-medium text-accent">
                        {`${OBJECT_KIND_NAMES[use.kind]} ${use.id}`}
                    </NameLink>
                    <span className="text-text-muted">
                        {" · "}
                        {use.goal !== undefined && `goal ${use.goal}: `}
                        {use.where}
                    </span>
                </li>
            ))}
        </ul>
    );
}

/**
 * Everything in a game that names an object (issue 1818), each a link to the editor that shows it.
 * A flag's uses are split into what sets it and what reads it; an act's include those of its goals.
 */
export function UsedBy({ target, game, className }: { target: GameObjectEntry; game: readonly GameObjectEntry[]; className?: string }) {
    const uses = useMemo(() => usesOf(target, game), [target, game]);
    const heading = (text: string) => <h3 className="text-xs font-medium text-text-secondary">{text}</h3>;
    return (
        <section aria-label="Used by" className={cn("space-y-2 rounded-lg border border-border p-3", className)} data-testid="used-by">
            {target.kind === "flag" && uses.length > 0 ? (
                <>
                    {heading("Set by")}
                    <UseList label="Set by" uses={uses.filter((u) => u.role === "set")} empty="Nothing sets it yet." />
                    {heading("Read by")}
                    <UseList label="Read by" uses={uses.filter((u) => u.role === "read")} empty="Nothing reads it yet." />
                </>
            ) : (
                <>
                    {heading("Used by")}
                    <UseList label="Used by" uses={uses} empty="Nothing uses it yet." />
                </>
            )}
        </section>
    );
}
