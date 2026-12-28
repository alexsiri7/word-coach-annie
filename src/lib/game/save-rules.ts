// What makes a save, or an import, acceptable to the rest of the game.
import { UserFacingError } from "@/lib/controllers/errors";
import { isOnFloor, pointLabel, unitsOf } from "@/lib/game/floor";
import { goalTree } from "@/lib/game/goal-tree";
import { entityNames } from "@/lib/game/hotspot-names";
import { modelKindMatches, modelKindText, modelLinksOf, referenceFound, referenceKindText, referencesOf } from "@/lib/game/references";
import {
    formatPath,
    isEntityHotspot,
    type Act,
    type FloorPoint,
    type GameObjectEntry,
    type GameObjectKind,
    type Model,
    type Room,
} from "@/schemas/game-objects";

export const isSame = (a: GameObjectEntry, kind: GameObjectKind, id: string) => a.kind === kind && a.object.id === id;

/** The ids of the game's objects, by kind; goals count as a kind, holding every act's goals, nested ones included. */
function existingIds(entries: GameObjectEntry[]): Map<string, Set<string>> {
    const ids = new Map<string, Set<string>>();
    const add = (kind: string, id: string) => ids.set(kind, (ids.get(kind) ?? new Set()).add(id));
    for (const entry of entries) {
        add(entry.kind, entry.object.id);
        if (entry.kind === "act") goalTree(entry.object.goals).forEach(({ goal }) => add("goal", goal.id));
    }
    return ids;
}

function checkGoalsAreUnique(act: Act, others: GameObjectEntry[]) {
    const owner = new Map<string, string>();
    for (const other of others) if (other.kind === "act") goalTree(other.object.goals).forEach(({ goal }) => owner.set(goal.id, other.object.id));
    for (const { goal, path } of goalTree(act.goals)) {
        const taken = owner.get(goal.id);
        if (taken !== undefined) {
            throw new UserFacingError(`${formatPath([...path, "id"], act)}: goal "${goal.id}" already belongs to act "${taken}"`);
        }
    }
}

/** A rule may name only objects the game has, the object being saved included. */
function checkReferences(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const ids = existingIds(game);
    const missing = referencesOf(entry).find((ref) => !referenceFound(ref, (kind, id) => ids.get(kind)?.has(id) ?? false));
    if (missing) {
        throw new UserFacingError(`${formatPath(missing.path, entry.object)}: there is no ${referenceKindText(missing)} "${missing.id}" in this game`);
    }
}

/** An object's models must be in the registry and of the kind each use needs. */
function checkModels(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const kinds = new Map(game.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.kind]] : [])));
    for (const use of modelLinksOf(entry)) {
        const kind = kinds.get(use.id);
        const where = formatPath(use.path, entry.object);
        if (kind === undefined) throw new UserFacingError(`${where}: there is no model "${use.id}" in this game`);
        if (!modelKindMatches(use, kind)) throw new UserFacingError(`${where}: model "${use.id}" is a ${kind} model, not a ${modelKindText(use)} model`);
    }
}

/** A model saved as another kind would leave the objects that use it as its old kind with the wrong one. */
function checkModelKindKept(model: Model, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "model" || stored.object.kind === model.kind) return;
    for (const other of others) {
        const use = modelLinksOf(other).find((u) => u.id === model.id && modelKindMatches(u, stored.object.kind) && !modelKindMatches(u, model.kind));
        if (use) {
            throw new UserFacingError(
                `kind: model "${model.id}" is used as a ${modelKindText(use)} model by ${other.kind} "${other.object.id}" at ${formatPath(use.path, other.object)}`,
            );
        }
    }
}

/**
 * A goTo's arrival must be on the floor of the room it goes to; a missing room is checkReferences'.
 * An arrival written in other units than that floor (a game moving its rooms to metres, Punland
 * #233, one room at a time) can't be placed on it: the linter reports it, and the save goes ahead.
 */
function checkArrivals(entry: GameObjectEntry, game: GameObjectEntry[]) {
    const floors = new Map(game.flatMap((e) => (e.kind === "room" ? [[e.object.id, e.object.walkable]] : [])));
    for (const ref of referencesOf(entry)) {
        const floor = floors.get(ref.id);
        if (ref.kind !== "room" || !ref.arrival || !floor || !sameUnits(ref.arrival.point, floor) || isOnFloor(ref.arrival.point, floor)) continue;
        throw new UserFacingError(
            `${formatPath(ref.arrival.path, entry.object)}: ${pointLabel(ref.arrival.point)} is off the floor of room "${ref.id}"`,
        );
    }
}

/**
 * A room saved with a new floor would leave an arrival that was on its old floor off the new one.
 * A floor moved to other units (scene pixels to metres, Punland #233) takes its arrivals with it:
 * they are moved to its units with it, and the linter reports any that aren't.
 */
function checkFloorKeepsArrivals(room: Room, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "room") return;
    if (!sameUnits(room.start, stored.object.walkable)) return;
    for (const other of others) {
        const ref = referencesOf(other).find(
            (r) =>
                r.kind === "room" &&
                r.id === room.id &&
                r.arrival &&
                isOnFloor(r.arrival.point, stored.object.walkable) &&
                !isOnFloor(r.arrival.point, room.walkable),
        );
        if (ref?.arrival) {
            throw new UserFacingError(
                `walkable: ${other.kind} "${other.object.id}" arrives at ${pointLabel(ref.arrival.point)} at ${formatPath(ref.arrival.path, other.object)}, which is off this floor`,
            );
        }
    }
}

/** Whether a point is written in the units of a floor (Punland #233: metres or scene pixels). */
function sameUnits(point: FloorPoint, floor: FloorPoint[]): boolean {
    return floor.length === 0 || unitsOf(point) === unitsOf(floor[0]);
}

/** An act saved without a goal it had would leave the rules that name that goal pointing at nothing. */
function checkDroppedGoals(act: Act, stored: GameObjectEntry | undefined, others: GameObjectEntry[]) {
    if (stored?.kind !== "act") return;
    const kept = new Set(goalTree(act.goals).map((p) => p.goal.id));
    const dropped = new Set(goalTree(stored.object.goals).map((p) => p.goal.id).filter((id) => !kept.has(id)));
    for (const other of others) {
        const ref = referencesOf(other).find((r) => r.kind === "goal" && dropped.has(r.id));
        if (ref) {
            throw new UserFacingError(
                `goals: goal "${ref.id}" is still named by ${other.kind} "${other.object.id}" at ${formatPath(ref.path, other.object)}`,
            );
        }
    }
}

/**
 * The room as it is stored: an entity hotspot keeps a name only where it is its own, unlike its
 * entity's. A room saved as it was read (each hotspot named after its entity) stores no names, so
 * renaming the character renames its hotspots; one given another name keeps it.
 */
function withOwnNamesOnly(room: Room, entities: ReadonlyMap<string, string>): Room {
    return {
        ...room,
        hotspots: room.hotspots.map((h) => {
            if (!isEntityHotspot(h) || h.name === undefined) return h;
            const inherited = entities.get(h.target.entity);
            if (inherited === undefined || h.name !== inherited) return h;
            const { name: _inherited, ...rest } = h;
            return rest;
        }),
    };
}

/**
 * The entry as a save stores it, once it fits the rest of the game: `stored` is the object it
 * replaces, `others` the game's other objects. The first rule it breaks refuses it.
 */
export function acceptedEntry(entry: GameObjectEntry, stored: GameObjectEntry | undefined, others: GameObjectEntry[]): GameObjectEntry {
    let accepted = entry;
    if (entry.kind === "act") {
        checkGoalsAreUnique(entry.object, others);
        checkDroppedGoals(entry.object, stored, others);
    }
    if (entry.kind === "model") checkModelKindKept(entry.object, stored, others);
    if (entry.kind === "room") {
        checkFloorKeepsArrivals(entry.object, stored, others);
        accepted = { ...entry, object: withOwnNamesOnly(entry.object, entityNames(others)) };
    }
    const game = [...others, accepted];
    checkReferences(accepted, game);
    checkModels(accepted, game);
    checkArrivals(accepted, game);
    return accepted;
}

/**
 * Checks a whole game at once, as an import brings it: no object twice and no goal in two
 * acts. A rule or a model link naming an object the game lacks is restored as it was exported:
 * a confirmed delete leaves such names behind, and reporting them is the linter's.
 */
export function checkGame(entries: GameObjectEntry[]) {
    entries.forEach((entry, i) => {
        const earlier = entries.slice(0, i);
        const { kind, object } = entry;
        if (earlier.some((e) => isSame(e, kind, object.id))) throw new UserFacingError(`there are two of ${kind} "${object.id}"`);
        try {
            if (entry.kind === "act") checkGoalsAreUnique(entry.object, earlier);
        } catch (error) {
            if (error instanceof UserFacingError) throw new UserFacingError(`${kind} "${object.id}": ${error.message}`);
            throw error;
        }
    });
}
