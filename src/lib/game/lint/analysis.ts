import { goalTree } from "@/lib/game/goal-tree";
import { entityNames, hotspotName } from "@/lib/game/hotspot-names";
import { canGive, mayKnow } from "@/lib/game/knowledge";
import type { Report } from "@/lib/game/lint/finding";
import { flatEffects, triggersOf, type Trigger } from "@/lib/game/lint/triggers";
import type { ModelIndex } from "@/lib/game/model-index";
import type { ReferenceKind } from "@/lib/game/references";
import { isEntityHotspot, isPatrolStop, patrolPointsOf, serviceTablePlace, type Character, type Condition, type Effect, type EntityHotspot, type GameObjectEntry, type GameObjectKind, type Goal, type Knowledge, type Path, type Ranking, type Room } from "@/schemas/game-objects";

export type EntryOf<K extends GameObjectKind> = Extract<GameObjectEntry, { kind: K }>;

export interface GameAnalysis {
    entries: GameObjectEntry[];
    /** The model files the game ships, when fetched. */
    modelIndex?: ModelIndex | null;
    /** The nodes of each model file, when the index lists them. */
    modelNodes?: Extract<ModelIndex, { files: unknown }>["nodes"];
    game?: EntryOf<"game">;
    weeksEntry?: EntryOf<"weeks">;
    /** Whether the game has an object, or a goal of an act, a reference can name. */
    has(kind: ReferenceKind, id: string): boolean;

    triggers: Trigger[];
    /** Every effect of every trigger, nested ones too. */
    allEffects: Effect[];

    rooms: EntryOf<"room">[];
    roomsById: ReadonlyMap<string, Room>;
    /** The rooms the player can get to from the start. */
    reachedRooms: ReadonlySet<string>;
    /** The names of characters and props by id. */
    entities: ReadonlyMap<string, string>;
    props: ReadonlySet<string>;
    characterIds: ReadonlySet<string>;
    /** Each model's file by the model's id. */
    modelFiles: ReadonlyMap<string, string>;
    /** Each prop's model file by the prop's id. */
    objectModelFiles: ReadonlyMap<string, string>;

    characters: Character[];
    knowledge: EntryOf<"knowledge">[];
    /** The characters who can tell a knowledge item. */
    givers(k: Knowledge): Character[];
    /** The characters with an improvised conversation. */
    talkers: ReadonlySet<string>;
    rankings: ReadonlyMap<string, Ranking>;
    /** The instruments each character plays. */
    plays: ReadonlyMap<string, readonly string[]>;
    itemNames: ReadonlyMap<string, string>;
    /** The stats each computed stat is the sum of. */
    sums: ReadonlyMap<string, readonly string[]>;

    /** Every value some effect sets each flag to. */
    flagValues: ReadonlyMap<string, readonly unknown[]>;
    /** The items the player can ever get. */
    obtainable: ReadonlySet<string>;
    /** The items some `wear` puts on (Punland schema 1.36). */
    worn: ReadonlySet<string>;

    acts: EntryOf<"act">[];
    goals: ReadonlyMap<string, Goal>;
    /** The goals some `reachGoal` reaches. */
    goalsReached: ReadonlySet<string>;
    /** A leaf is reached by a reachGoal; a parent by one, or once all its children are. */
    completes(goal: Goal): boolean;
    /** Whether `target` is the goal `id` or one under it. */
    within(id: string, target: string | undefined): boolean;
    /** Adding or reaching a goal shows it and the hidden goals above it. */
    showsGoal(e: Effect, id: string): boolean;
    /** A goal some goal opens once reached shows then, with the hidden goals above it. */
    opened(goal: Goal): boolean;
    /** A hidden goal nothing ever shows. */
    hiddenForGood(goal: Goal): boolean;
    /** Why a condition can never hold, or null when it might. */
    never(c: Condition): string | null;
}

/** One check: reads the finished analysis and reports what it finds. */
export type Rule = (analysis: GameAnalysis, report: Report) => void;

/**
 * What the lint rules share about a game: each fact computed once, here, before any rule runs. A
 * value only one rule reads is local to that rule.
 */
export function analyseGame(entries: GameObjectEntry[], modelIndex?: ModelIndex | null): GameAnalysis {
    const ids = existing(entries);
    const game = entries.find((e) => e.kind === "game");
    const weeksEntry = entries.find((e) => e.kind === "weeks");
    const triggers = entries.flatMap(triggersOf);
    const allEffects = triggers.flatMap((t) => flatEffects(t.effects));
    const rooms = entries.filter((e) => e.kind === "room");
    const roomsById = new Map(entries.flatMap((e) => (e.kind === "room" ? [[e.object.id, e.object] as const] : [])));
    const reachedRooms = reachedRoomsOf({ entries, game, weeksEntry, triggers, allEffects, roomsById });
    const modelFiles = new Map(entries.flatMap((e) => (e.kind === "model" ? [[e.object.id, e.object.file] as const] : [])));
    const objectModelFiles = new Map(
        entries.flatMap((e) => {
            if (e.kind !== "object") return [];
            const file = modelFiles.get(e.object.model);
            return file ? [[e.object.id, file] as const] : [];
        }),
    );
    const characters = entries.flatMap((e) => (e.kind === "character" ? [e.object] : []));
    const knowledge = entries.flatMap((e) => (e.kind === "knowledge" ? [e] : []));
    const sums = new Map(entries.flatMap((e) => (e.kind === "stat" && e.object.sumOf ? [[e.object.id, e.object.sumOf] as const] : [])));
    const acts = entries.filter((e) => e.kind === "act");
    const goals = new Map(entries.flatMap((e) => (e.kind === "act" ? goalTree(e.object.goals).map((p) => [p.goal.id, p.goal] as const) : [])));
    const { statGain, gathered, ...totals } = effectTotals(allEffects, game?.object.start.items ?? []);
    const goalFacts = goalFactsOf(goals, totals.goalsReached, allEffects);
    const mostOf = mostOfStat(entries, sums, statGain);

    return {
        entries,
        modelIndex,
        modelNodes: modelIndex && "nodes" in modelIndex ? modelIndex.nodes : undefined,
        game,
        weeksEntry,
        has: (kind, id) => ids.get(kind)?.has(id) ?? false,
        triggers,
        allEffects,
        rooms,
        roomsById,
        reachedRooms,
        entities: entityNames(entries),
        props: new Set(entries.filter((e) => e.kind === "object").map((e) => e.object.id)),
        characterIds: new Set(characters.map((c) => c.id)),
        modelFiles,
        objectModelFiles,
        characters,
        knowledge,
        // A spread item (Punland schema 1.58) always has holders among its townsfolk.
        givers: (k) => characters.filter((c) => canGive(c, k) || mayKnow(c, k)),
        talkers: new Set(entries.flatMap((e) => (e.kind === "conversation" && e.object.nodes.some((n) => n.type === "improv") ? [e.object.character] : []))),
        rankings: new Map(entries.flatMap((e) => (e.kind === "ranking" ? [[e.object.id, e.object] as const] : []))),
        plays: new Map(characters.map((c) => [c.id, (c.plays ?? []).map((p) => p.instrument)] as const)),
        itemNames: new Map(entries.flatMap((e) => (e.kind === "item" ? [[e.object.id, e.object.name] as const] : []))),
        sums,
        ...totals,
        acts,
        goals,
        ...goalFacts,
        never: neverOf({ ...totals, ...goalFacts, goals, reachedRooms, gathered, mostOf }),
    };
}

/** The doors a character can come in by. */
export const doorsIn = (room: Room) => new Set(room.hotspots.filter((h) => !isEntityHotspot(h) && h.door === true).map((h) => h.id));

/** The characters placed in a room. */
export const placedCharactersIn = (room: Room, characterIds: ReadonlySet<string>) =>
    new Set(room.hotspots.filter(isEntityHotspot).map((h) => h.target.entity).filter((id) => characterIds.has(id)));

/** The places in a room some character serves. */
export const servedPlacesIn = (room: Room) =>
    new Set(room.hotspots.filter(isEntityHotspot).flatMap((h) => (h.target.serves?.tables ?? []).map(serviceTablePlace)));

type Placeables = Pick<GameAnalysis, "entities" | "props">;

/** The characters and props a room places, each with the path of its target and what messages call it. */
export const placementsIn = ({ entities, props }: Placeables, room: Room): { h: EntityHotspot; at: Path; who: string; isProp: boolean }[] =>
    room.hotspots.flatMap((h, index) =>
        isEntityHotspot(h) ? [{ h, at: ["hotspots", index, "target"], who: hotspotName(h, entities), isProp: props.has(h.target.entity) }] : [],
    );

/** The stops of a room's patrols and errands, including stops inside `{ pick, from }` pools. */
export const stopsIn = (placeables: Placeables, room: Room) =>
    placementsIn(placeables, room).flatMap(({ h, at, who }) =>
        patrolPointsOf(h.target.patrol).flatMap(({ point, path }) => (isPatrolStop(point) ? [{ point, stopPath: [...at, "patrol", ...path], who }] : [])),
    );

function existing(entries: GameObjectEntry[]): Map<ReferenceKind, Set<string>> {
    const ids = new Map<ReferenceKind, Set<string>>();
    const add = (kind: ReferenceKind, id: string) => {
        if (!ids.has(kind)) ids.set(kind, new Set());
        ids.get(kind)!.add(id);
    };
    for (const entry of entries) {
        if (entry.kind !== "game" && entry.kind !== "puzzle" && entry.kind !== "weeks" && entry.kind !== "routine" && entry.kind !== "preset") add(entry.kind, entry.object.id);
        if (entry.kind === "act") goalTree(entry.object.goals).forEach(({ goal }) => add("goal", goal.id));
    }
    return ids;
}

function reachedRoomsOf({ entries, game, weeksEntry, triggers, allEffects, roomsById }: Pick<GameAnalysis, "entries" | "game" | "weeksEntry" | "triggers" | "allEffects" | "roomsById">): Set<string> {
    const reached = new Set<string>();
    const queue: string[] = [];
    const visit = (id: string | undefined) => {
        if (id && roomsById.has(id) && !reached.has(id)) {
            reached.add(id);
            queue.push(id);
        }
    };
    if (game) visit(game.object.start.room);
    for (const e of entries) if (e.kind === "world") visit(e.object.start);
    // Sleeping at the end of a day or starting day 1 moves the player to weeks.day.sleep.room (schema 1.51).
    const weeksSleepRoom = weeksEntry?.object.day?.sleep?.room;
    if (weeksSleepRoom && allEffects.some((eff) => "endDay" in eff || "startDay" in eff)) visit(weeksSleepRoom);
    // The day before show night ends in weeks.day.eve.room (schema 1.72).
    const weeksEveRoom = weeksEntry?.object.day?.eve?.room;
    if (weeksEveRoom && allEffects.some((eff) => "endDay" in eff)) visit(weeksEveRoom);
    // Effects outside rooms (items, characters, conversations, acts, watches, knowledge) can run from anywhere.
    for (const t of triggers) if (!t.room) flatEffects(t.effects).forEach((eff) => "goTo" in eff && visit(eff.goTo));
    while (queue.length) {
        const id = queue.shift()!;
        for (const t of triggers) if (t.room === id) flatEffects(t.effects).forEach((eff) => "goTo" in eff && visit(eff.goTo));
    }
    return reached;
}

/** What the game can ever make true, as an upper bound: each effect counted once. */
function effectTotals(allEffects: readonly Effect[], startItems: readonly string[]) {
    const statGain = new Map<string, number>();
    const flagValues = new Map<string, unknown[]>();
    const obtainable = new Set<string>(startItems);
    const goalsReached = new Set<string>();
    const gathered = new Set<string>();
    const worn = new Set<string>();
    for (const eff of allEffects) {
        if ("changeStat" in eff) {
            if (typeof eff.by === "number") {
                if (eff.by > 0) statGain.set(eff.changeStat, (statGain.get(eff.changeStat) ?? 0) + eff.by);
            } else {
                // A computed amount `stat * times + plus` capped at `max` (schema 1.54):
                // if `times === 0`, the gain is constant (`plus`, capped at `max`); otherwise
                // capped at `max` when given, or unbounded (`Infinity`) without `max`.
                const times = eff.by.times ?? 1;
                const plus = eff.by.plus ?? 0;
                const cap = times === 0 ? (eff.by.max !== undefined ? Math.min(plus, eff.by.max) : plus) : (eff.by.max ?? Infinity);
                if (cap > 0) statGain.set(eff.changeStat, (statGain.get(eff.changeStat) ?? 0) + cap);
            }
        }
        // A memories-based compose raises its `quality` stat by up to 5 × 20 = 100 per song (schema 1.48).
        if ("compose" in eff && eff.memories && eff.quality !== undefined) statGain.set(eff.quality, (statGain.get(eff.quality) ?? 0) + 100);
        if ("set" in eff) flagValues.set(eff.set, [...(flagValues.get(eff.set) ?? []), eff.to]);
        if ("give" in eff) obtainable.add(eff.give);
        if ("pickUp" in eff) obtainable.add(eff.pickUp);
        if ("reachGoal" in eff) goalsReached.add(eff.reachGoal);
        if ("gather" in eff) gathered.add(eff.gather);
        if ("wear" in eff) worn.add(eff.wear);
    }
    return { statGain, flagValues, obtainable, goalsReached, gathered, worn };
}

/** The most a stat can reach: its start and every gain, or for a computed stat its parts' most. */
function mostOfStat(entries: GameObjectEntry[], sums: GameAnalysis["sums"], statGain: ReadonlyMap<string, number>) {
    const statStart = new Map(entries.flatMap((e) => (e.kind === "stat" ? [[e.object.id, e.object.start] as const] : [])));
    const mostOf = (id: string, seen: ReadonlySet<string> = new Set()): number => {
        const parts = sums.get(id);
        if (!parts) return (statStart.get(id) ?? 0) + (statGain.get(id) ?? 0);
        return seen.has(id) ? 0 : parts.reduce((total, part) => total + mostOf(part, new Set([...seen, id])), 0);
    };
    return mostOf;
}

/** When goals complete and when they show. */
function goalFactsOf(goals: GameAnalysis["goals"], goalsReached: ReadonlySet<string>, allEffects: readonly Effect[]) {
    const completes = (goal: Goal): boolean =>
        goalsReached.has(goal.id) || (!!goal.goals?.length && goal.goals.every(completes));
    const within = (id: string, target: string | undefined) => {
        const goal = goals.get(id);
        return !!goal && goalTree([goal]).some((p) => p.goal.id === target);
    };
    const showsGoal = (e: Effect, id: string) => within(id, "addGoal" in e ? e.addGoal : "reachGoal" in e ? e.reachGoal : undefined);
    const opened = (goal: Goal) => [...goals.values()].some((g) => (g.opens ?? []).some((id) => within(goal.id, id)) && completes(g));
    const shows = (goal: Goal) => allEffects.some((e) => showsGoal(e, goal.id)) || opened(goal);
    const hiddenForGood = (goal: Goal) => goal.hidden === true && !shows(goal);
    return { completes, within, showsGoal, opened, hiddenForGood };
}

interface NeverFacts extends Pick<GameAnalysis, "flagValues" | "obtainable" | "worn" | "goals" | "completes" | "hiddenForGood" | "reachedRooms"> {
    gathered: ReadonlySet<string>;
    mostOf(stat: string): number;
}

function neverOf({ flagValues, obtainable, worn, goals, completes, hiddenForGood, reachedRooms, gathered, mostOf }: NeverFacts) {
    const never = (c: Condition): string | null => {
        if ("stat" in c) {
            // Against another stat, which may rise or fall, there is no fixed bar to check.
            if (typeof c.atLeast === "object") return null;
            const best = mostOf(c.stat);
            return best >= c.atLeast ? null : `${c.stat} can reach at most ${best}, not ${c.atLeast}`;
        }
        if ("flag" in c) {
            const values = flagValues.get(c.flag);
            if (!values) return `nothing sets flag ${c.flag}`;
            if (c.is !== undefined && !values.some((v) => v === c.is)) return `nothing sets flag ${c.flag} to ${String(c.is)}`;
            return null;
        }
        if ("has" in c) return obtainable.has(c.has) ? null : `the player can never get ${c.has}`;
        if ("wearing" in c) {
            if (!obtainable.has(c.wearing)) return `the player can never get ${c.wearing}`;
            return worn.has(c.wearing) ? null : `nothing puts on ${c.wearing}`;
        }
        if ("pickedUp" in c) return obtainable.has(c.pickedUp) ? null : `the player can never pick up ${c.pickedUp}`;
        if ("goal" in c) {
            const goal = goals.get(c.goal);
            return goal && completes(goal) ? null : `nothing reaches goal ${c.goal}`;
        }
        if ("shown" in c) {
            const goal = goals.get(c.shown);
            return goal && hiddenForGood(goal) ? `nothing adds or reaches goal ${c.shown}` : null;
        }
        if ("visited" in c) return reachedRooms.has(c.visited) ? null : `room ${c.visited} can never be reached`;
        if ("ran" in c) return reachedRooms.has(c.ran) ? null : `room ${c.ran} can never be reached`;
        if ("gathered" in c) return gathered.has(c.gathered) ? null : `nothing gathers ${c.gathered}`;
        if ("any" in c) {
            const reasons = c.any.map(never);
            return reasons.every((r) => r !== null) ? (reasons[0] ?? null) : null;
        }
        if ("act" in c) return null; // checked by the act chain (progress-rules.ts)
        return null;
    };
    return never;
}
