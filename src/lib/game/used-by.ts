import type { EditorTarget } from "@/lib/game/editor-href";
import { goalTree } from "@/lib/game/goal-tree";
import { linksOf, referencesOf, type Reference } from "@/lib/game/references";
import { formatPath, type GameObjectEntry, type GameObjectKind, type Path } from "@/schemas/game-objects";

/**
 * How a use treats what it names. A flag is set by an effect (`set`) and read by a condition
 * (`flag`); every other use only names its object.
 */
export type UseRole = "set" | "read" | "names";

/** One place in another object that names an object (issue 1818). */
export interface Use {
    /** The object that names it. */
    kind: GameObjectKind;
    id: string;
    /** Where in that object, as a path and as `formatPath` writes it (a delete's `usedBy`). */
    path: Path;
    field: string;
    /** The same place, for a reader: `hotspots counter › interactions 1 › effects 2 › reach goal`. */
    where: string;
    role: UseRole;
    /** The act's goal it names, when the object used is an act. */
    goal?: string;
    /** The editor that shows this place: the object's, or its cutscene's for a room's opening or a character's goal reaction. */
    target: EditorTarget;
}

/** A field's name as words: `reachGoal` → `reach goal`. */
const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/**
 * A path in an object as a reader would follow it: keys as words, a list's member by its id when
 * it has one (a hotspot, a node, a goal…) and otherwise counted from 1.
 */
export function readablePath(path: Path, object: unknown): string {
    const parts: string[] = [];
    let at: unknown = object;
    path.forEach((segment) => {
        const next: unknown = typeof at === "object" && at !== null ? Reflect.get(at, segment) : undefined;
        if (typeof segment === "string") parts.push(words(segment));
        else {
            const id = typeof next === "object" && next !== null ? Reflect.get(next, "id") : undefined;
            const member = typeof id === "string" && id ? id : String(segment + 1);
            if (parts.length) parts[parts.length - 1] += ` ${member}`;
            else parts.push(member);
        }
        at = next;
    });
    return parts.join(" › ");
}

/** The editor that shows a place in an object: a room's `onStart` and a character's `onGoal` are cutscenes. */
function targetOf(entry: GameObjectEntry, path: Path): EditorTarget {
    const { kind, object } = entry;
    const scene = typeof path[1] === "number" ? path[1] : undefined;
    if (kind === "room" && path[0] === "onStart") return { kind: "cutscene", owner: { kind, id: object.id }, scene };
    if (kind === "character" && path[0] === "onGoal") return { kind: "cutscene", owner: { kind, id: object.id }, scene };
    return kind === "game" || kind === "weeks" ? { kind } : { kind, id: object.id };
}

/** Every reference an object makes, in its rules and outside them; an object being edited may be half made, and then names nothing. */
function namesOf(entry: GameObjectEntry): Reference[] {
    const safely = (walk: (entry: GameObjectEntry) => Reference[]) => {
        try {
            return walk(entry);
        } catch {
            return [];
        }
    };
    return [...safely(referencesOf), ...safely(linksOf)];
}

/**
 * Every place in a game's other objects that names `target`, in their rules or their links,
 * with what each place does to it; for an act, the places that name any of its goals. The game
 * may hold `target` itself, whose own references are not uses.
 */
export function usesOf(target: GameObjectEntry, game: readonly GameObjectEntry[]): Use[] {
    const targetId = target.object.id;
    const goals = new Set(target.kind === "act" ? goalTree(target.object.goals ?? []).map((p) => p.goal.id) : []);
    // Knowledge answers a question or a goal (orKind): an answer names whichever the game has.
    const names = (ref: Reference) =>
        ((ref.kind === target.kind || ref.orKind === target.kind) && ref.id === targetId) ||
        ((ref.kind === "goal" || ref.orKind === "goal") && goals.has(ref.id));
    return game
        .filter((other) => !(other.kind === target.kind && other.object.id === targetId))
        .flatMap((other) =>
            namesOf(other)
                .filter(names)
                .map((ref): Use => ({
                    kind: other.kind,
                    id: other.object.id,
                    path: ref.path,
                    field: formatPath(ref.path, other.object),
                    where: readablePath(ref.path, other.object),
                    role: target.kind !== "flag" ? "names" : ref.path.at(-1) === "set" ? "set" : "read",
                    ...((ref.kind === "goal" || ref.orKind === "goal") && goals.has(ref.id) && { goal: ref.id }),
                    target: targetOf(other, ref.path),
                })),
        );
}
