"use client";

import { useMemo } from "react";
import { Clapperboard, DoorOpen } from "lucide-react";
import { HubRow } from "@/components/game-editor/character-overview";
import { NameLink } from "@/components/game-editor/editor-link";
import { whenSummary } from "@/lib/game/cutscene";
import { roomHub } from "@/lib/game/hub";
import type { Room } from "@/schemas/game-objects";

/**
 * What of a room is made elsewhere (issue 1819): its opening cutscene, edited in Cutscenes, and the
 * exits of other rooms that lead into it. `rooms` are the game's rooms as the room editor loaded them.
 */
export function RoomOverview({ room, rooms }: { room: Room; rooms: readonly Room[] }) {
    const hub = useMemo(() => roomHub(room, rooms), [room, rooms]);
    const opening = room.onStart ?? [];
    const owner = { kind: "room" as const, id: room.id };
    return (
        <section aria-label={`Everything about ${room.id}`} className="mb-4 rounded-md border border-border bg-surface-raised/40 px-3 py-2 text-xs" data-testid="room-overview">
            <HubRow
                icon={Clapperboard}
                label="Opening cutscene"
                count={opening.length}
                links={<NameLink target={{ kind: "cutscene", owner }} className="text-accent">Edit in Cutscenes</NameLink>}
            >
                {opening.map((r, i) => (
                    <li key={i}>
                        <NameLink target={{ kind: "cutscene", owner, scene: i }}>{`Reaction ${i + 1}: when ${whenSummary(r.when)}`}</NameLink>
                    </li>
                ))}
            </HubRow>
            <HubRow icon={DoorOpen} label="Ways in" count={hub.entrances.length}>
                {hub.entrances.map((e) => (
                    <li key={`${e.room}/${e.hotspot}`}>
                        <NameLink target={{ kind: "room", id: e.room }} className="text-accent">{e.roomLabel || e.room}</NameLink>
                        <span className="text-text-muted">{` · hotspot ${e.hotspot}`}</span>
                    </li>
                ))}
            </HubRow>
        </section>
    );
}
