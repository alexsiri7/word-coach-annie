import type { EditorTarget } from "@/lib/game/editor-href";
import { goalTree } from "@/lib/game/goal-tree";
import type { PlayStart } from "@/lib/game/play";
import type { GameObjectKind } from "@/schemas/game-objects";

/**
 * What the jump box (issue 1817) finds: every game object of every kind, each room's hotspots,
 * each cutscene (a room's opening, a character's goal reaction) and each act's goals, by name and
 * id, each with the editor that opens it; a room also with where a play from it starts.
 */
export interface JumpEntry {
    /** Unique among the entries. */
    key: string;
    /** What it is called: its name, or its id when it has none. */
    name: string;
    /** Its id, or the owner's for what has none of its own (a cutscene). */
    id: string;
    /** What it is, e.g. "Room", "Hotspot in the Pub". */
    what: string;
    target: EditorTarget;
    play?: PlayStart;
}

/** What each kind is called, for one of it. */
export const KIND_NOUNS: Record<GameObjectKind, string> = {
    game: "Game settings", item: "Item", flag: "Flag", stat: "Stat", act: "Act", world: "World", puzzle: "Puzzle", character: "Character",
    object: "Prop", model: "Model", room: "Room", conversation: "Conversation", question: "Question", knowledge: "Knowledge", ranking: "Ranking",
    watch: "Watch", instrument: "Instrument", weeks: "Weeks",
};

/** A game object as far as the jump box reads it: the game objects API's shape, loosely. */
type Loose = Record<string, unknown> & { id: string };
type LooseGoal = { id: string; name?: string; goals?: LooseGoal[] };

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);

/** What an object is called: its name, or the words that stand for it, or its id. */
export function objectName(object: Loose): string {
    const place = object.place as { name?: unknown } | undefined;
    return str(object.name) ?? str(object.text) ?? str(object.fact) ?? str(place?.name) ?? str(object.label) ?? object.id;
}

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** Every entry of a game, given each kind's objects as the game objects API lists them. */
export function jumpEntries(byKind: Partial<Record<GameObjectKind, Loose[]>>): JumpEntry[] {
    const entries: JumpEntry[] = [];
    const names = new Map<string, string>();
    for (const kind of ["character", "object"] as const) for (const o of byKind[kind] ?? []) names.set(o.id, objectName(o));
    for (const [kind, objects] of Object.entries(byKind) as [GameObjectKind, Loose[]][]) {
        for (const object of objects ?? []) {
            entries.push({
                key: `${kind}:${object.id}`,
                name: objectName(object),
                id: object.id,
                what: KIND_NOUNS[kind] ?? kind,
                target: kind === "game" || kind === "weeks" ? { kind } : { kind, id: object.id },
                ...(kind === "room" ? { play: { room: object.id } } : {}),
            });
        }
    }
    for (const room of byKind.room ?? []) {
        const roomName = objectName(room);
        for (const h of list<{ id: string; name?: string; target?: { entity?: string } }>(room.hotspots)) {
            const entity = h.target?.entity;
            entries.push({
                key: `hotspot:${room.id}:${h.id}`,
                name: str(h.name) ?? (entity ? names.get(entity) ?? entity : h.id),
                id: h.id,
                what: `Hotspot in ${roomName}`,
                target: { kind: "room", id: room.id },
            });
        }
        list(room.onStart).forEach((_, scene) => {
            entries.push({
                key: `cutscene:room:${room.id}:${scene}`,
                name: `${roomName}: opening${scene > 0 ? ` ${scene + 1}` : ""}`,
                id: room.id,
                what: "Cutscene",
                target: { kind: "cutscene", owner: { kind: "room", id: room.id }, scene },
            });
        });
    }
    for (const character of byKind.character ?? []) {
        list(character.onGoal).forEach((_, scene) => {
            entries.push({
                key: `cutscene:character:${character.id}:${scene}`,
                name: `${objectName(character)}: goal reaction${scene > 0 ? ` ${scene + 1}` : ""}`,
                id: character.id,
                what: "Cutscene",
                target: { kind: "cutscene", owner: { kind: "character", id: character.id }, scene },
            });
        });
    }
    for (const act of byKind.act ?? []) {
        for (const { goal } of goalTree(list<LooseGoal>(act.goals))) {
            entries.push({
                key: `goal:${act.id}:${goal.id}`,
                name: str(goal.name) ?? goal.id,
                id: goal.id,
                what: `Goal in ${objectName(act)}`,
                target: { kind: "act", id: act.id },
            });
        }
    }
    return entries;
}

/**
 * The entries a query finds, best first, at most `limit`: each word of the query must be in the
 * entry's name, id or what it is; a name or id that is the query, then one that starts with it,
 * then one with a word that starts with it, come first.
 */
export function searchJump(entries: readonly JumpEntry[], query: string, limit = 50): JumpEntry[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/);
    const scored: { entry: JumpEntry; score: number; at: number }[] = [];
    entries.forEach((entry, at) => {
        const name = entry.name.toLowerCase();
        const id = entry.id.toLowerCase();
        const hay = `${name} ${id} ${entry.what.toLowerCase()}`;
        if (!words.every((w) => hay.includes(w))) return;
        const score =
            name === q || id === q ? 0
            : name.startsWith(q) || id.startsWith(q) ? 1
            : new RegExp(`(^|[^a-z0-9])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(`${name} ${id}`) ? 2
            : 3;
        scored.push({ entry, score, at });
    });
    return scored.sort((a, b) => a.score - b.score || a.at - b.at).slice(0, limit).map((s) => s.entry);
}
