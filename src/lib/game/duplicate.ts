import { goalTree } from "@/lib/game/goal-tree";
import { referencesOf } from "@/lib/game/references";
import type { Act, GameObjectEntry, Hotspot, Path, Room } from "@/schemas/game-objects";

/**
 * Copies of game objects, hotspots and cutscene scenes (issue 1822): the same thing under a fresh
 * id nothing uses yet, so the author can start from one that is nearly right.
 */

/** `<id>-copy`, else `<id>-copy-2`, `<id>-copy-3`…: the first that `taken` says is free. */
export function copyId(id: string, taken: (id: string) => boolean): string {
    for (let n = 1; ; n++) {
        const candidate = n === 1 ? `${id}-copy` : `${id}-copy-${n}`;
        if (!taken(candidate)) return candidate;
    }
}

function setAt(object: unknown, path: Path, value: unknown): void {
    const parent = path
        .slice(0, -1)
        .reduce<unknown>((at, key) => (at !== null && typeof at === "object" ? (at as Record<string | number, unknown>)[key] : undefined), object);
    if (parent !== null && typeof parent === "object") (parent as Record<string | number, unknown>)[path[path.length - 1]] = value;
}

/**
 * A copy of an act whose goals have fresh ids, since a goal id names one goal in the whole game;
 * the copy's own rules that named the act's goals (a goal it opens, a goal reached) name the copies.
 */
function copyAct(act: Act, id: string, acts: readonly Pick<Act, "goals">[]): Act {
    const copy = structuredClone({ ...act, id });
    const used = new Set([...acts, act].flatMap((a) => goalTree(a.goals ?? []).map((p) => p.goal.id)));
    const renamed = new Map<string, string>();
    for (const { goal } of goalTree(copy.goals ?? [])) {
        const fresh = copyId(goal.id, (g) => used.has(g));
        used.add(fresh);
        renamed.set(goal.id, fresh);
        goal.id = fresh;
    }
    for (const ref of referencesOf({ kind: "act", object: copy } as GameObjectEntry)) {
        const to = ref.kind === "goal" ? renamed.get(ref.id) : undefined;
        if (to !== undefined) setAt(copy, ref.path, to);
    }
    return copy;
}

/**
 * A copy of a game object of `kind` under a fresh id among `siblings` (the game's objects of that
 * kind). An act's goals get fresh ids among the goals of `acts`, every act of the game.
 */
export function duplicateObject<T extends { id: string }>(kind: string, object: T, siblings: readonly { id: string }[], acts: readonly Pick<Act, "goals">[] = []): T {
    const ids = new Set(siblings.map((o) => o.id));
    const id = copyId(object.id, (c) => ids.has(c));
    if (kind === "act") return copyAct(object as unknown as Act, id, acts) as unknown as T;
    return structuredClone({ ...object, id });
}

/** A room with a copy of its hotspot `id` right after it, under an id no other hotspot of the room has; null when there is no such hotspot. */
export function duplicateHotspot(room: Room, id: string): { room: Room; hotspot: Hotspot } | null {
    const at = room.hotspots.findIndex((h) => h.id === id);
    if (at < 0) return null;
    const ids = new Set(room.hotspots.map((h) => h.id));
    const hotspot: Hotspot = structuredClone({ ...room.hotspots[at], id: copyId(id, (c) => ids.has(c)) });
    return { room: { ...room, hotspots: [...room.hotspots.slice(0, at + 1), hotspot, ...room.hotspots.slice(at + 1)] }, hotspot };
}

/** A list with a copy of its member `index` right after it: a cutscene's scenes, which have no ids. */
export function duplicateAt<T>(list: readonly T[], index: number): T[] {
    if (index < 0 || index >= list.length) return [...list];
    return [...list.slice(0, index + 1), structuredClone(list[index]), ...list.slice(index + 1)];
}
