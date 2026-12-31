import { goalTree } from "@/lib/game/goal-tree";
import { linksOf, referencesOf, type Reference } from "@/lib/game/references";
import { idProblem, isGameObjectKind, unknownKindMessage, type Conversation, type DialogueNode, type GameObjectEntry, type Path } from "@/schemas/game-objects";

/**
 * Renaming an id (#1821): an object's, or a goal's (goals live in acts, their ids unique across
 * the game), with every place the game names it. The places are the ones references.ts lists, so
 * a reference it learns is renamed too; nothing here is written per field.
 */

/** A hotspot's entity may name a character or an object: a character wins (hotspot-names.ts). */
const ENTITY_KINDS: readonly string[] = ["character", "object"];

/** "player" names the protagonist wherever an entity can be named (a line's speaker, a move, a zoom). */
const PROTAGONIST = "player";

export interface Renamed {
    /** The objects that changed, as they were and as they are now, in the game's order. */
    changed: { before: GameObjectEntry; after: GameObjectEntry }[];
    /** The act that holds the goal, when a goal was renamed. */
    act?: string;
}

/** A refusal: the rename changes nothing. `missing` when there is nothing of that kind and id to rename. */
export class RenameProblem extends Error {
    constructor(
        message: string,
        readonly missing = false,
    ) {
        super(message);
    }
}

const pathKey = (path: Path) => JSON.stringify(path);

/** The kinds that have each id: goals count as a kind, holding every act's goals. */
function idsByKind(entries: readonly GameObjectEntry[]): Map<string, Set<string>> {
    const ids = new Map<string, Set<string>>();
    const add = (kind: string, id: string) => ids.set(kind, (ids.get(kind) ?? new Set()).add(id));
    for (const entry of entries) {
        add(entry.kind, entry.object.id);
        if (entry.kind === "act") goalTree(entry.object.goals).forEach(({ goal }) => add("goal", goal.id));
    }
    return ids;
}

/**
 * The places an object names `kind` `id`. A place listed under several kinds (a hotspot's entity:
 * a character or an object; what knowledge answers: a question or a goal) names the first of them
 * the game has with that id, as a read resolves it.
 */
function placesNaming(entry: GameObjectEntry, kind: string, id: string, ids: Map<string, Set<string>>): Path[] {
    const byPath = new Map<string, Reference[]>();
    for (const ref of [...referencesOf(entry), ...linksOf(entry)]) {
        // A stat's plusCarried names items by its keys: renameInGame renames those keys itself.
        if (ref.id !== id || (entry.kind === "stat" && ref.path[0] === "plusCarried")) continue;
        const key = pathKey(ref.path);
        byPath.set(key, [...(byPath.get(key) ?? []), ref]);
    }
    return [...byPath.values()].flatMap((refs) => {
        // A place can name one of several kinds (knowledge answers a question or a goal, `orKind`).
        const kinds = refs.flatMap((r) => (r.orKind ? [r.kind, r.orKind] : [r.kind]));
        const named = kinds.length === 1 ? kinds[0] : (kinds.find((k) => ids.get(k)?.has(id)) ?? kinds[0]);
        return named === kind ? [refs[0].path] : [];
    });
}

/** A copy of `object` with the value at `path` replaced. */
function withValueAt<T>(object: T, path: Path, value: string): T {
    if (path.length === 0) return value as T;
    const [head, ...rest] = path;
    if (Array.isArray(object)) return object.map((member, i) => (i === head ? withValueAt(member, rest, value) : member)) as T;
    const record = object as Record<string, unknown>;
    return { ...record, [head]: withValueAt(record[head as string], rest, value) } as T;
}

/** Refuses a rename that cannot be made, with why. */
function checkRename(kind: string, oldId: string, newId: string, entries: readonly GameObjectEntry[], ids: Map<string, Set<string>>): void {
    const refuse = (message: string): never => {
        throw new RenameProblem(message);
    };
    if (kind === "game") refuse('The game\'s settings are always "game"; they have no other id');
    if (kind === "weeks") refuse('The game\'s weeks config is always "weeks"; it has no other id');
    if (kind !== "goal" && !isGameObjectKind(kind)) refuse(unknownKindMessage(kind));
    if (!ids.get(kind)?.has(oldId)) throw new RenameProblem(`There is no ${kind} "${oldId}" in this game`, true);
    if (newId === oldId) refuse(`${kind} "${oldId}" already has that id`);
    const problem = idProblem(newId);
    if (problem) refuse(problem);
    if (ids.get(kind)?.has(newId)) {
        if (kind === "goal") {
            const act = entries.find((e) => e.kind === "act" && goalTree(e.object.goals).some(({ goal }) => goal.id === newId));
            refuse(`There is already a goal "${newId}" (in act "${act?.object.id}"); goal ids are unique across the game`);
        }
        refuse(`There is already a ${kind} "${newId}"`);
    }
    if (ENTITY_KINDS.includes(kind)) {
        if (newId === PROTAGONIST) refuse(`"${PROTAGONIST}" stands for the protagonist, so no ${kind} can have it as its id`);
        const other = ENTITY_KINDS.find((k) => k !== kind && ids.get(k)?.has(newId));
        if (other) refuse(`There is already a ${other} "${newId}", and a room's hotspot names characters and objects alike`);
    }
}

/**
 * The game with `kind` `oldId` renamed to `newId` everywhere: the object itself (or the goal in its
 * act) and every rule and link that names it. Refused with a RenameProblem, changing nothing, for
 * the game's settings, an unknown kind, a missing object, an invalid id or one already taken.
 */
export function renameInGame(entries: readonly GameObjectEntry[], kind: string, oldId: string, newId: string): Renamed {
    const ids = idsByKind(entries);
    checkRename(kind, oldId, newId, entries, ids);

    let act: string | undefined;
    const changed = entries.flatMap((before) => {
        let after = before;
        if (kind === "goal" && before.kind === "act") {
            const placed = goalTree(before.object.goals).find(({ goal }) => goal.id === oldId);
            if (placed) {
                act = before.object.id;
                after = { ...after, object: withValueAt(after.object, [...placed.path, "id"], newId) } as GameObjectEntry;
            }
        }
        for (const path of placesNaming(before, kind, oldId, ids)) {
            after = { ...after, object: withValueAt(after.object, path, newId) } as GameObjectEntry;
        }
        if (kind === "item" && after.kind === "stat" && after.object.plusCarried && Object.hasOwn(after.object.plusCarried, oldId)) {
            const plusCarried = Object.fromEntries(Object.entries(after.object.plusCarried).map(([item, n]) => [item === oldId ? newId : item, n]));
            after = { ...after, object: { ...after.object, plusCarried } } as GameObjectEntry;
        }
        if (before.kind === kind && before.object.id === oldId) after = { ...after, object: { ...after.object, id: newId } } as GameObjectEntry;
        return after === before ? [] : [{ before, after }];
    });
    return { changed, ...(act !== undefined && { act }) };
}

/** New ids for some of a conversation's nodes, by their current ids. */
export interface NodeRenames {
    id: string;
    nodes: Record<string, string>;
}

const newNodeId = (nodes: Record<string, string>, id: string): string => (Object.hasOwn(nodes, id) ? nodes[id] : id);

/** A conversation with its nodes renamed: their ids, its entry, and every link between them. */
function withNodesRenamed(conversation: Conversation, nodes: Record<string, string>): Conversation {
    const link = (next: string | null) => (next === null ? null : newNodeId(nodes, next));
    return {
        ...conversation,
        entry: newNodeId(nodes, conversation.entry),
        nodes: conversation.nodes.map((node): DialogueNode => {
            const id = newNodeId(nodes, node.id);
            switch (node.type) {
                case "line":
                case "action":
                    return { ...node, id, next: link(node.next) };
                case "choice":
                    return { ...node, id, options: node.options.map((o) => ({ ...o, next: link(o.next) })) };
                case "branch":
                    return { ...node, id, then: link(node.then), else: link(node.else) };
                case "improv":
                    return {
                        ...node,
                        id,
                        outcomes: node.outcomes.map((o) => ({ ...o, next: link(o.next) })),
                        ...(node.fallback && { fallback: { ...node.fallback, next: link(node.fallback.next) } }),
                    };
            }
        }),
    };
}

/** A copy of `value` in which every `converse` effect that starts at a renamed node names its new id; `value` itself when none does. */
function withConverseAt<T>(value: T, renames: ReadonlyMap<string, Record<string, string>>): T {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) {
        const members = value.map((member) => withConverseAt(member, renames));
        return members.some((member, i) => member !== value[i]) ? (members as T) : value;
    }
    const record = value as Record<string, unknown>;
    const nodes = typeof record.converse === "string" ? renames.get(record.converse) : undefined;
    const entries = Object.entries(record).map(([key, member]): [string, unknown] => [
        key,
        nodes && key === "at" && typeof member === "string" ? newNodeId(nodes, member) : withConverseAt(member, renames),
    ]);
    return entries.some(([key, member]) => member !== record[key]) ? (Object.fromEntries(entries) as T) : value;
}

/**
 * The game with nodes of some conversations renamed: the nodes, the links between them, and every
 * `converse` effect of the game that starts at one. Two nodes may swap ids. Refused with a
 * RenameProblem, changing nothing, for a conversation or node the game lacks, a conversation given
 * twice, an invalid id, or one that two nodes of a conversation would have.
 */
export function renameNodesInGame(entries: readonly GameObjectEntry[], conversations: readonly NodeRenames[]): Renamed {
    const renames = new Map<string, Record<string, string>>();
    for (const { id, nodes } of conversations) {
        const entry = entries.find((e) => e.kind === "conversation" && e.object.id === id);
        if (entry?.kind !== "conversation") throw new RenameProblem(`There is no conversation "${id}" in this game`, true);
        if (renames.has(id)) throw new RenameProblem(`conversation "${id}" is given twice`);
        const ids = entry.object.nodes.map((n) => n.id);
        for (const [from, to] of Object.entries(nodes)) {
            if (!ids.includes(from)) throw new RenameProblem(`conversation "${id}" has no node "${from}"`, true);
            const problem = idProblem(to);
            if (problem) throw new RenameProblem(`conversation "${id}", node "${from}": ${problem}`);
        }
        const taken = new Set<string>();
        for (const nodeId of ids.map((n) => newNodeId(nodes, n))) {
            if (taken.has(nodeId)) throw new RenameProblem(`conversation "${id}" would have two nodes "${nodeId}"`);
            taken.add(nodeId);
        }
        renames.set(id, nodes);
    }
    const changed = entries.flatMap((before) => {
        const nodes = before.kind === "conversation" ? renames.get(before.object.id) : undefined;
        const renamed = before.kind === "conversation" && nodes ? withNodesRenamed(before.object, nodes) : before.object;
        const object = withConverseAt(renamed, renames);
        return object === before.object ? [] : [{ before, after: { ...before, object } as GameObjectEntry }];
    });
    return { changed };
}
