import { formatPath, isEntityHotspot, type Character, type Conversation, type GameObjectEntry, type Knowledge, type Path, type Room } from "@/schemas/game-objects";
import type { EditorTarget } from "@/lib/game/editor-href";
import { canGive } from "@/lib/game/knowledge";
import { referencesOf } from "@/lib/game/references";

/**
 * Everything about a character or a room in one place (issue 1819): what of the game is spread
 * over other editors, gathered from the objects already loaded, each with the editor it is made in.
 */

/** A rule elsewhere in the game, with the editor it is edited in. */
export interface RuleSite {
    /** The object the rule is in. */
    kind: GameObjectEntry["kind"];
    id: string;
    path: Path;
    /** Where in the object, as an author finds it (`hotspots[door].interactions[0].effects[1]`). */
    where: string;
    /** Where it is edited: a room's opening and a character's goal reactions are cutscenes. */
    target: EditorTarget;
}

/** Where a character stands: an entity hotspot of a room that places it. */
export interface Placement {
    room: string;
    roomLabel: string;
    hotspot: string;
    /** The hotspot's own name, when it has one apart from the character's. */
    name?: string;
}

export interface CharacterHub {
    conversations: string[];
    /** Its goal reactions: the conditions each runs on, as cutscenes. */
    goalReactions: number;
    placements: Placement[];
    /** The knowledge it can tell: its own, and the common knowledge it is not a stranger to. */
    knowledge: { id: string; common: boolean }[];
    /** The rules that start a talk or a chat with it. */
    talkedToBy: RuleSite[];
}

export interface RoomHub {
    /** The reactions of its opening cutscene. */
    opening: number;
    /** The hotspots of other rooms whose rules send the player into it. */
    entrances: { room: string; roomLabel: string; hotspot: string }[];
}

/** An object's references; one held partial (as loaded mid-edit, or a stub) names nothing rather than failing the overview. */
function referencesIn(entry: GameObjectEntry) {
    try {
        return referencesOf(entry);
    } catch {
        return [];
    }
}

/** The editor a rule at `path` in an object is edited in. */
export function ruleTarget(kind: GameObjectEntry["kind"], id: string, path: Path): EditorTarget {
    const scene = typeof path[1] === "number" ? path[1] : undefined;
    if (kind === "room" && path[0] === "onStart") return { kind: "cutscene", owner: { kind: "room", id }, scene };
    if (kind === "character" && path[0] === "onGoal") return { kind: "cutscene", owner: { kind: "character", id }, scene };
    return { kind, id };
}

export function characterHub(character: Character, entries: readonly GameObjectEntry[]): CharacterHub {
    const of = <K extends GameObjectEntry["kind"]>(kind: K) =>
        entries.flatMap((e) => (e.kind === kind ? [e.object as Extract<GameObjectEntry, { kind: K }>["object"]] : []));
    const rooms = of("room") as Room[];
    const placements = rooms.flatMap((room) =>
        (room.hotspots ?? []).flatMap((hotspot): Placement[] =>
            isEntityHotspot(hotspot) && hotspot.target.entity === character.id
                ? [{ room: room.id, roomLabel: room.label, hotspot: hotspot.id, ...(hotspot.name !== undefined && hotspot.name !== character.name && { name: hotspot.name }) }]
                : [],
        ),
    );
    const talkedToBy = entries.flatMap((entry) =>
        referencesIn(entry)
            .filter((r) => r.kind === "character" && r.id === character.id && (r.path.at(-1) === "talk" || r.path.at(-1) === "chat"))
            .map((r) => ({ kind: entry.kind, id: entry.object.id, path: r.path, where: formatPath(r.path.slice(0, -1), entry.object), target: ruleTarget(entry.kind, entry.object.id, r.path) })),
    );
    return {
        conversations: (of("conversation") as Conversation[]).filter((c) => c.character === character.id).map((c) => c.id),
        goalReactions: character.onGoal?.length ?? 0,
        placements,
        knowledge: (of("knowledge") as Knowledge[]).filter((k) => canGive(character, k)).map((k) => ({ id: k.id, common: k.common === true && !(character.knows ?? []).includes(k.id) })),
        talkedToBy,
    };
}

export function roomHub(room: Room, rooms: readonly Room[]): RoomHub {
    const entrances = rooms
        .filter((other) => other.id !== room.id)
        .flatMap((other) => {
            const hotspots = new Set(
                referencesIn({ kind: "room", object: other })
                    .filter((r) => r.kind === "room" && r.id === room.id && r.path[0] === "hotspots" && r.path.at(-1) === "goTo")
                    .map((r) => r.path[1] as number),
            );
            return [...hotspots].sort((a, b) => a - b).map((h) => ({ room: other.id, roomLabel: other.label, hotspot: other.hotspots[h].id }));
        });
    return { opening: room.onStart?.length ?? 0, entrances };
}
