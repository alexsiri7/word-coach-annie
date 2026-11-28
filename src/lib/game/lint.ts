import { allConditions, allHold, MAX_STATES, objectsOf, playGame, type Move, type Play } from "@/lib/game/play";
import { linksOf, referencesOf, rulesOf, type ModelLink, type Reference } from "@/lib/game/references";
import {
    formatPath,
    parseGameObject,
    parseStoredGameObject,
    type Act,
    type Condition,
    type GameObjectEntry,
    type GameObjectKind,
    type Path,
} from "@/schemas/game-objects";

export interface ObjectRef {
    kind: GameObjectKind;
    id: string;
}

export interface Finding {
    severity: "error" | "warning";
    message: string;
    object: ObjectRef;
    /** A path in the object, e.g. `hotspots[door].interactions[0].effects[0].goTo`; empty when the finding is about the whole object. */
    field: string;
    /** The other places the finding is about, e.g. the interaction that still needs an item another takes. */
    related?: { object: ObjectRef; field: string }[];
}

export interface LintResult {
    errors: Finding[];
    warnings: Finding[];
}

/** An object as the game stores it. */
export interface StoredObject {
    kind: GameObjectKind;
    id: string;
    object: unknown;
}

type Place = { object: ObjectRef; field: string };

const GAME: ObjectRef = { kind: "game", id: "game" };

const refOf = (entry: GameObjectEntry): ObjectRef => ({ kind: entry.kind, id: entry.object.id });

/**
 * Checks a game's objects together: each against its schema, the objects each one names,
 * then the game as a player can play it, and what it holds that nothing uses or that is not
 * finished. Errors block an export; warnings do not.
 */
export function lintGame(stored: StoredObject[]): LintResult {
    const errors: Finding[] = [];
    const warnings: Finding[] = [];
    const entries: GameObjectEntry[] = [];
    for (const { kind, id, object } of stored) {
        const saved = parseGameObject(kind, object);
        if (!saved.success) errors.push(error({ kind, id }, saved.field, saved.message));
        const parsed = saved.success ? saved : parseStoredGameObject(kind, object);
        if (parsed.success) entries.push(parsed.entry);
    }
    const where = placer(entries);

    if (objectsOf(entries, "game").length === 0) errors.push(error(GAME, "", "The game has no settings: its start room, start items and protagonist"));
    if (objectsOf(entries, "act").length === 0) errors.push(error(GAME, "", "The game has no act: play starts in the first one"));
    errors.push(...referenceErrors(entries));

    const play = playGame(entries);
    if (play && !play.complete) {
        warnings.push(warning(GAME, "", `A player can bring this game to more than ${MAX_STATES} states, so reachability and softlocks were not checked`));
    } else if (play) {
        errors.push(...unreachedRooms(entries, play), ...unreachedEndings(entries, play), ...unsolvablePuzzles(entries, play), ...softlocks(play, where));
    }

    warnings.push(...unreadFlags(entries, where), ...unusedItems(entries), ...unfinishedModels(entries), ...improvWithoutFallback(entries));
    return { errors, warnings };
}

function error(object: ObjectRef, field: string, message: string, related?: Place[]): Finding {
    return { severity: "error", message, object, field, ...(related?.length && { related }) };
}

function warning(object: ObjectRef, field: string, message: string, related?: Place[]): Finding {
    return { severity: "warning", message, object, field, ...(related?.length && { related }) };
}

/** A path in one of the game's objects, as a place a finding names. */
function placer(entries: GameObjectEntry[]) {
    const objects = new Map(entries.map((e) => [`${e.kind}:${e.object.id}`, e.object]));
    return (object: ObjectRef, path: Path): Place => ({ object, field: formatPath(path, objects.get(`${object.kind}:${object.id}`)) });
}

const article = (word: string) => (/^[aeiou]/.test(word) ? "an" : "a");

function describe(condition: Condition): string {
    if ("has" in condition) return `the player carries item "${condition.has}"`;
    if ("pickedUp" in condition) return `item "${condition.pickedUp}" has been picked up`;
    if ("gathered" in condition) return `"${condition.gathered}" has been gathered`;
    if ("flag" in condition) return `flag "${condition.flag}" is ${JSON.stringify(condition.is ?? true)}`;
    if ("stat" in condition) return `stat "${condition.stat}" is at least ${condition.atLeast}`;
    if ("act" in condition) return `act "${condition.act}" is being played`;
    if ("goal" in condition) return `goal "${condition.goal}" is reached`;
    if ("visited" in condition) return `room "${condition.visited}" has been visited`;
    if ("world" in condition) return `the player is in world "${condition.world}"`;
    return `not: ${describe(condition.not)}`;
}

// ─── Schema and references ───────────────────────────────────────────────────

function referenceErrors(entries: GameObjectEntry[]): Finding[] {
    const ids = new Map<string, Set<string>>();
    const add = (kind: string, id: string) => ids.set(kind, (ids.get(kind) ?? new Set()).add(id));
    const modelKinds = new Map<string, string>();
    for (const entry of entries) {
        add(entry.kind, entry.object.id);
        if (entry.kind === "act") entry.object.goals.forEach((goal) => add("goal", goal.id));
        if (entry.kind === "model") modelKinds.set(entry.object.id, entry.object.kind);
    }
    const exists = (ref: Reference) => ids.get(ref.kind)?.has(ref.id) ?? false;

    return entries.flatMap((entry) => {
        // A hotspot's entity names a character or an object, so it is two references at one path.
        const byPath = new Map<string, Reference[]>();
        for (const ref of [...referencesOf(entry), ...linksOf(entry)]) {
            const field = formatPath(ref.path, entry.object);
            byPath.set(field, [...(byPath.get(field) ?? []), ref]);
        }
        return [...byPath].flatMap(([field, refs]): Finding[] => {
            if (!refs.some(exists)) {
                const kinds = [...new Set(refs.map((r) => r.kind))].join(" or ");
                return [error(refOf(entry), field, `there is no ${kinds} "${refs[0].id}" in this game`)];
            }
            const model = refs.find((r): r is ModelLink => "modelKind" in r);
            const kind = model && modelKinds.get(model.id);
            if (model && kind !== undefined && kind !== model.modelKind) {
                return [error(refOf(entry), field, `model "${model.id}" is ${article(kind)} ${kind} model, not ${article(model.modelKind)} ${model.modelKind} model`)];
            }
            return [];
        });
    });
}

// ─── Reachability ────────────────────────────────────────────────────────────

function unreachedRooms(entries: GameObjectEntry[], play: Play): Finding[] {
    const reached = new Set(play.states.map((s) => s.room));
    return objectsOf(entries, "room")
        .filter((room) => !reached.has(room.id))
        .map((room) => error({ kind: "room", id: room.id }, "", `room "${room.id}" can never be reached: no exit, effect or world the player can get to leads to it`));
}

const isEnding = (act: Act) => !act.next?.length;

function unreachedEndings(entries: GameObjectEntry[], play: Play): Finding[] {
    const acts = objectsOf(entries, "act");
    const byId = new Map(acts.map((a) => [a.id, a]));
    const played = new Set(play.states.map((s) => s.act));
    return acts.filter(isEnding).flatMap((ending): Finding[] => {
        const at: ObjectRef = { kind: "act", id: ending.id };
        if (played.has(ending.id)) {
            if (play.states.some((s, i) => s.act === ending.id && play.finished[i])) return [];
            const g = ending.goals.findIndex((goal) => !play.states.some((s) => s.act === ending.id && s.goals.includes(goal.id)));
            if (g >= 0) return [error(at, formatPath(["goals", g], ending), `ending "${ending.id}" is reached, but its goal "${ending.goals[g].id}" never is`)];
            return [error(at, "goals", `ending "${ending.id}" is reached, but its goals are never all reached together`)];
        }
        const ways = acts.flatMap((act) => (act.next ?? []).flatMap((next, k) => (next.act === ending.id ? [{ act, k }] : [])));
        if (ways.length === 0) return [error(at, "", `ending "${ending.id}" can never be reached: no act leads to it`)];
        const reasons = ways.map(({ act, k }) => whyNotTaken(act, k, play, byId));
        return [error(at, "", `ending "${ending.id}" can never be reached: ${reasons.map((r) => r.reason).join("; ")}`, reasons.map((r) => r.place))];
    });
}

/** Why act's `k`th next entry is never taken. */
function whyNotTaken(act: Act, k: number, play: Play, acts: Map<string, Act>): { reason: string; place: Place } {
    const object: ObjectRef = { kind: "act", id: act.id };
    const place = (path: Path) => ({ object, field: formatPath(path, acts.get(act.id)) });
    const end = play.actEnds.get(act.id);
    if (!end) return { reason: `act "${act.id}", which leads to it, never has all its goals reached`, place: place(["goals"]) };
    const when = act.next?.[k].when ?? [];
    const c = when.findIndex((_, i) => !end.held.has(`${k}:${i}`));
    if (c >= 0) {
        return {
            reason: `act "${act.id}" leads to it only when ${describe(when[c])}, which never holds when its goals are reached`,
            place: place(["next", k, "when", c]),
        };
    }
    if ([...end.taken].some((j) => j < k)) return { reason: `an earlier next entry of act "${act.id}" is always taken`, place: place(["next", k]) };
    return { reason: `the conditions of act "${act.id}"'s next entry never all hold together`, place: place(["next", k, "when"]) };
}

function unsolvablePuzzles(entries: GameObjectEntry[], play: Play): Finding[] {
    const ever = (conditions: Condition[]) => play.states.some((s) => allHold(s, conditions));
    return objectsOf(entries, "puzzle").flatMap((puzzle): Finding[] => {
        if (ever([...puzzle.requires, puzzle.solvedWhen])) return [];
        const at: ObjectRef = { kind: "puzzle", id: puzzle.id };
        const r = puzzle.requires.findIndex((c) => !ever([c]));
        if (r >= 0) return [error(at, formatPath(["requires", r], puzzle), `puzzle "${puzzle.id}" can never be solved: it requires that ${describe(puzzle.requires[r])}, which never holds`)];
        if (!ever([puzzle.solvedWhen])) return [error(at, "solvedWhen", `puzzle "${puzzle.id}" can never be solved: it is solved when ${describe(puzzle.solvedWhen)}, which never holds`)];
        return [error(at, "", `puzzle "${puzzle.id}" can never be solved: what it requires and what solves it never hold together`)];
    });
}

// ─── Softlocks ───────────────────────────────────────────────────────────────

const moveKey = (move: Move) => `${move.kind}:${move.id}:${JSON.stringify(move.path)}`;

/** The states from which the game can still be finished. */
function liveStates(play: Play): Set<number> {
    const before = new Map<number, number[]>();
    for (const { from, to } of play.moves) before.set(to, [...(before.get(to) ?? []), from]);
    const live = new Set(play.finished.flatMap((finished, i) => (finished ? [i] : [])));
    const queue = [...live];
    for (let to = queue.pop(); to !== undefined; to = queue.pop()) {
        for (const from of before.get(to) ?? []) {
            if (!live.has(from)) {
                live.add(from);
                queue.push(from);
            }
        }
    }
    return live;
}

/** What a move needs: the items, flags and stats its conditions and its use read. */
function needsOf(move: Move) {
    const conditions = allConditions(move.when);
    return {
        items: new Set([...(move.item === undefined ? [] : [move.item]), ...conditions.flatMap((c) => ("has" in c ? [c.has] : []))]),
        flags: new Set(conditions.flatMap((c) => ("flag" in c ? [c.flag] : []))),
        stats: new Set(conditions.flatMap((c) => ("stat" in c ? [c.stat] : []))),
    };
}

/**
 * Every move that takes the player from a state the game can still be finished from to one
 * it cannot, named with what it lost and the moves that still needed that.
 */
function softlocks(play: Play, where: ReturnType<typeof placer>): Finding[] {
    const live = liveStates(play);
    if (live.size === 0) return [];
    const stuck = new Map<string, { move: Move; steps: { from: number; to: number }[] }>();
    const onTheWay: Move[] = [];
    for (const { from, to, move } of play.moves) {
        if (!live.has(from)) continue;
        if (live.has(to)) {
            onTheWay.push(move);
            continue;
        }
        const key = moveKey(move);
        stuck.set(key, { move, steps: [...(stuck.get(key)?.steps ?? []), { from, to }] });
    }
    return [...stuck].map(([key, { move, steps }]) => {
        const items = new Set<string>();
        const flags = new Set<string>();
        const stats = new Set<string>();
        const rooms = new Set<string>();
        for (const step of steps) {
            const [before, after] = [play.states[step.from], play.states[step.to]];
            before.carried.filter((i) => !after.carried.includes(i)).forEach((i) => items.add(i));
            Object.keys({ ...before.flags, ...after.flags }).filter((f) => before.flags[f] !== after.flags[f]).forEach((f) => flags.add(f));
            Object.keys(before.stats).filter((s) => before.stats[s] !== after.stats[s]).forEach((s) => stats.add(s));
            if (before.room !== after.room) rooms.add(after.room);
        }
        const needers = new Map<string, Place>();
        for (const other of onTheWay) {
            const otherKey = moveKey(other);
            if (otherKey === key || needers.has(otherKey)) continue;
            const needs = needsOf(other);
            if ([...items].some((i) => needs.items.has(i)) || [...flags].some((f) => needs.flags.has(f)) || [...stats].some((s) => needs.stats.has(s))) {
                needers.set(otherKey, where({ kind: other.kind, id: other.id }, other.path));
            }
        }
        const lost = [
            ...[...items].map((i) => `it takes item "${i}"`),
            ...[...flags].map((f) => `it changes flag "${f}"`),
            ...[...stats].map((s) => `it changes stat "${s}"`),
        ];
        const what = lost.length > 0 ? `: ${lost.join(", ")}` : rooms.size > 0 ? `: it leads to room ${[...rooms].map((r) => `"${r}"`).join(" or ")}, and the game cannot be finished from there` : "";
        const by = [...needers.values()].map((p) => `${p.object.kind} "${p.object.id}" at ${p.field}`);
        const still = by.length > 0 ? `, which ${by.join(" and ")} still need${by.length === 1 ? "s" : ""}` : "";
        const at = where({ kind: move.kind, id: move.id }, move.path);
        return error(at.object, at.field, `After this runs, the game can no longer be finished${what}${still}`, [...needers.values()]);
    });
}

// ─── Unused and incomplete ───────────────────────────────────────────────────

function unreadFlags(entries: GameObjectEntry[], where: ReturnType<typeof placer>): Finding[] {
    const parts = entries.flatMap((entry) => rulesOf(entry).map((part) => ({ entry, part })));
    const read = new Set(allConditions(parts.flatMap(({ part }) => ("condition" in part ? [part.condition] : []))).flatMap((c) => ("flag" in c ? [c.flag] : [])));
    return objectsOf(entries, "flag").flatMap((flag): Finding[] => {
        if (read.has(flag.id)) return [];
        const setters = parts.flatMap(({ entry, part }) =>
            "effect" in part && "set" in part.effect && part.effect.set === flag.id ? [where(refOf(entry), part.path)] : [],
        );
        if (setters.length === 0) return [];
        return [warning({ kind: "flag", id: flag.id }, "", `flag "${flag.id}" is set, but no condition reads it`, setters)];
    });
}

function unusedItems(entries: GameObjectEntry[]): Finding[] {
    const used = new Set<string>();
    for (const entry of entries) {
        if (entry.kind === "item" && (entry.object.uses?.length || entry.object.onUse?.length)) used.add(entry.object.id);
        for (const part of rulesOf(entry)) {
            if ("ref" in part && part.ref.kind === "item") used.add(part.ref.id);
            if ("condition" in part) {
                for (const c of allConditions([part.condition])) {
                    if ("has" in c) used.add(c.has);
                    if ("pickedUp" in c) used.add(c.pickedUp);
                }
            }
        }
        for (const link of linksOf(entry)) if (link.kind === "item" && link.path.at(-1) === "unlessHas") used.add(link.id);
    }
    return objectsOf(entries, "item")
        .filter((item) => !used.has(item.id))
        .map((item) => warning({ kind: "item", id: item.id }, "", `item "${item.id}" is not used: no interaction, condition or other item uses it`));
}

function unfinishedModels(entries: GameObjectEntry[]): Finding[] {
    return objectsOf(entries, "model")
        .filter((model) => model.status !== "final")
        .map((model) => warning({ kind: "model", id: model.id }, "status", `model "${model.id}" is still ${model.status === "placeholder" ? "a placeholder" : "in progress"}`));
}

function improvWithoutFallback(entries: GameObjectEntry[]): Finding[] {
    return objectsOf(entries, "conversation").flatMap((conversation) =>
        conversation.nodes.flatMap((node, n) =>
            node.type === "improv" && !node.fallback
                ? [warning(
                    { kind: "conversation", id: conversation.id },
                    formatPath(["nodes", n, "fallback"], conversation),
                    `improv node "${node.id}" has no fallback for when the turn limit is reached or the AI is unavailable`,
                )]
                : [],
        ),
    );
}
