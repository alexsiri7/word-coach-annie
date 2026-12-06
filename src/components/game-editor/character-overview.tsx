"use client";

import { useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { BookOpen, Clapperboard, DoorOpen, MessagesSquare, Megaphone } from "lucide-react";
import { whenSummary } from "@/lib/game/cutscene";
import { characterHub, type RuleSite } from "@/lib/game/hub";
import type { Character, GameObjectEntry } from "@/schemas/game-objects";
import { EditorLinkContext, NameLink } from "./editor-link";

/** The kinds the overview needs that the game objects page does not load. */
const FETCHED = ["conversation", "puzzle"] as const;

/** The game's conversations and puzzles, for the overview; empty while loading or on a failure. */
function useFetched(projectId: string | null): Record<(typeof FETCHED)[number], unknown[]> {
    const [lists, setLists] = useState<Record<(typeof FETCHED)[number], unknown[]>>({ conversation: [], puzzle: [] });
    useEffect(() => {
        if (!projectId) return;
        let live = true;
        Promise.all(
            FETCHED.map(async (kind) => {
                try {
                    const res = await fetch(`/api/projects/${projectId}/game/objects?kind=${kind}`);
                    if (!res?.ok) return [kind, []] as const;
                    const body = (await res.json()) as { objects?: unknown[] };
                    return [kind, Array.isArray(body?.objects) ? body.objects : []] as const;
                } catch {
                    return [kind, []] as const;
                }
            }),
        ).then((all) => {
            if (live) setLists(Object.fromEntries(all) as Record<(typeof FETCHED)[number], unknown[]>);
        });
        return () => {
            live = false;
        };
    }, [projectId]);
    return lists;
}

/** One line of the overview: what, how many, and what it links to; its list opens below when it has one. */
export function HubRow({ icon: Icon, label, count, links, children }: { icon: typeof BookOpen; label: string; count: number; links?: ReactNode; children?: ReactNode }) {
    const head = (
        <>
            <Icon className="h-3.5 w-3.5 shrink-0 text-text-muted" aria-hidden />
            <span className="font-medium">{label}</span>
            <span className="tabular-nums text-text-muted">{count}</span>
            {links}
        </>
    );
    if (!children || count === 0) return <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-0.5">{head}</div>;
    return (
        <details className="py-0.5 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 list-none">{head}</summary>
            <ul className="mt-1 ml-5 space-y-0.5 text-text-secondary">{children}</ul>
        </details>
    );
}

const ruleLabel = (site: RuleSite) => `${site.kind} ${site.id}${site.where ? ` · ${site.where}` : ""}`;

/**
 * Everything about a character in one place (issue 1819): its conversations, its goal reactions,
 * the rooms that place it, the knowledge it can tell and the rules that talk to it, each linked to
 * where it is edited. `objects` are the game's objects as the game objects page holds them.
 */
export function CharacterOverview({ character, objects }: { character: Character; objects: Partial<Record<string, readonly unknown[]>> }) {
    const projectId = useContext(EditorLinkContext);
    const fetched = useFetched(projectId);
    const hub = useMemo(() => {
        const entries = Object.entries({ ...objects, ...fetched }).flatMap(([kind, list]) =>
            (list ?? []).map((object) => ({ kind, object: kind === "character" && (object as Character).id === character.id ? character : object }) as GameObjectEntry),
        );
        return characterHub(character, entries);
    }, [character, objects, fetched]);
    const reactions = character.onGoal ?? [];
    const name = character.name || character.id;
    return (
        <section aria-label={`Everything about ${name}`} className="mb-3 rounded-md border border-border bg-surface-raised/40 px-3 py-2 text-xs" data-testid="character-overview">
            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-text-muted">Everything about {name}</h3>
            <HubRow
                icon={MessagesSquare}
                label="Conversations"
                count={hub.conversations.length}
                links={hub.conversations.length === 0 ? <span className="text-text-muted">none yet</span> : hub.conversations.map((c) => (
                    <NameLink key={c} target={{ kind: "conversation", id: c }} className="text-accent">{c}</NameLink>
                ))}
            />
            <HubRow
                icon={Clapperboard}
                label="Goal reactions"
                count={reactions.length}
                links={<NameLink target={{ kind: "cutscene", owner: { kind: "character", id: character.id } }} className="text-accent">Edit in Cutscenes</NameLink>}
            >
                {reactions.map((r, i) => (
                    <li key={i}>
                        <NameLink target={{ kind: "cutscene", owner: { kind: "character", id: character.id }, scene: i }}>{`Reaction ${i + 1}: when ${whenSummary(r.when)}`}</NameLink>
                    </li>
                ))}
            </HubRow>
            <HubRow icon={DoorOpen} label="Placed in" count={hub.placements.length}>
                {hub.placements.map((p) => (
                    <li key={`${p.room}/${p.hotspot}`}>
                        <NameLink target={{ kind: "room", id: p.room }} className="text-accent">{p.roomLabel || p.room}</NameLink>
                        <span className="text-text-muted">{` · hotspot ${p.hotspot}${p.name ? ` (“${p.name}”)` : ""}`}</span>
                    </li>
                ))}
            </HubRow>
            <HubRow icon={BookOpen} label="Can tell" count={hub.knowledge.length}>
                {hub.knowledge.map((k) => (
                    <li key={k.id}>
                        <NameLink target={{ kind: "knowledge", id: k.id }}>{k.id}</NameLink>
                        {k.common && <span className="text-text-muted"> · common</span>}
                    </li>
                ))}
            </HubRow>
            <HubRow icon={Megaphone} label="Talked to by" count={hub.talkedToBy.length}>
                {hub.talkedToBy.map((site, i) => (
                    <li key={i}>
                        <NameLink target={site.target}>{ruleLabel(site)}</NameLink>
                    </li>
                ))}
            </HubRow>
        </section>
    );
}
