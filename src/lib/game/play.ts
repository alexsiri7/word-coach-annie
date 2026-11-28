import { rulesOf } from "@/lib/game/references";
import type {
    Act, Character, Condition, Effect, FlagValue, GameObjectEntry, GameObjectKind, GameSettings, Item, Path, Room, World,
} from "@/schemas/game-objects";

/**
 * Every state a player can bring a game to, found by playing it as the Punland engine does
 * (alexsiri7/punland frontend/src/rules/apply.ts): from the start room with the start items,
 * in the first act, by activating hotspots with or without a carried item, using and
 * combining carried items, entering unlocked worlds, a room's `onStart` (it runs whenever a
 * play is loaded) and a conversation reaching its character's goal. Where the player stands,
 * walking and waits change nothing the rules read, so a state leaves them out, and it keeps
 * only the flags, items, materials and rooms that some condition reads.
 */

/** Past this many states the game is not played to the end, and nothing is concluded from the play. */
export const MAX_STATES = 20_000;

export interface PlayState {
    room: string;
    carried: string[];
    pickedUp: string[];
    gathered: string[];
    flags: Record<string, FlagValue>;
    stats: Record<string, number>;
    act: string;
    goals: string[];
    visited: string[];
    /** The room a goBack returns to. */
    back: string | null;
    /** Where each world was left, by world id. */
    left: Record<string, string>;
}

/** What the player did to go from one state to the next: the interaction or reaction that ran, where it is. */
export interface Move {
    kind: GameObjectKind;
    id: string;
    path: Path;
    /** What it needed: its conditions and, for a use, its item. */
    when: Condition[];
    item?: string;
}

/** How each of an act's next entries fared when the act's last goal was reached. */
export interface ActEnd {
    /** `entry:condition` indexes of the conditions that held at least once. */
    held: Set<string>;
    /** The entries that were taken. */
    taken: Set<number>;
}

export interface Play {
    /** False when the play stopped at MAX_STATES. */
    complete: boolean;
    states: PlayState[];
    /** A final act with all its goals reached: the game is over. */
    finished: boolean[];
    moves: { from: number; to: number; move: Move }[];
    /** By act id; an act whose goals are never all reached has none. */
    actEnds: Map<string, ActEnd>;
}

interface Content {
    start: GameSettings["start"];
    rooms: Map<string, Room>;
    worlds: World[];
    items: Map<string, Item>;
    characters: Map<string, Character>;
    acts: Map<string, Act>;
}

/** What a state keeps, beyond the room, the carried items and the act's progress. */
interface Tracked {
    flags: Set<string>;
    pickedUp: Set<string>;
    gathered: Set<string>;
    visited: Set<string>;
    back: boolean;
    /** A stat's value, kept to what its conditions can tell apart. */
    stat: (id: string, value: number) => number;
}

type ObjectByKind = { [E in GameObjectEntry as E["kind"]]: E["object"] };

const isOfKind = <K extends GameObjectKind>(entry: GameObjectEntry, kind: K): entry is GameObjectEntry & { object: ObjectByKind[K] } =>
    entry.kind === kind;

/** The game's objects of one kind. */
export function objectsOf<K extends GameObjectKind>(entries: GameObjectEntry[], kind: K): ObjectByKind[K][] {
    return entries.flatMap((e) => (isOfKind(e, kind) ? [e.object] : []));
}

const byId = <T extends { id: string }>(objects: T[]) => new Map(objects.map((o) => [o.id, o]));

/** The conditions, with those each `not` holds. */
export function allConditions(conditions: Condition[]): Condition[] {
    return conditions.flatMap((c) => ("not" in c ? [c, ...allConditions([c.not])] : [c]));
}

function trackedOf(entries: GameObjectEntry[]): Tracked {
    const parts = entries.flatMap(rulesOf);
    const conditions = allConditions(parts.flatMap((p) => ("condition" in p ? [p.condition] : [])));
    const effects = parts.flatMap((p) => ("effect" in p ? [p.effect] : []));
    const named = <N extends string>(name: N) =>
        new Set(conditions.flatMap((c) => (name in c ? [String((c as Record<N, unknown>)[name])] : [])));

    const thresholds = new Map<string, number[]>();
    for (const c of conditions) if ("stat" in c) thresholds.set(c.stat, [...(thresholds.get(c.stat) ?? []), c.atLeast]);
    const changes = new Map<string, number[]>();
    for (const e of effects) if ("changeStat" in e) changes.set(e.changeStat, [...(changes.get(e.changeStat) ?? []), e.by]);
    // Past its highest threshold a stat that only rises meets every condition on it, as below its lowest one that only falls meets none.
    const stat = (id: string, value: number) => {
        const at = thresholds.get(id);
        if (!at) return 0;
        const by = changes.get(id) ?? [];
        if (by.every((b) => b >= 0)) return Math.min(value, Math.max(...at));
        if (by.every((b) => b <= 0)) return Math.max(value, Math.min(...at) - 1);
        return value;
    };
    return {
        flags: named("flag"),
        pickedUp: named("pickedUp"),
        gathered: named("gathered"),
        visited: named("visited"),
        back: effects.some((e) => "goBack" in e),
        stat,
    };
}

/** As the engine's `holds`: a `world` condition holds only for an item's onUse, the one place given the world. */
function holds(state: PlayState, condition: Condition, world: string | null): boolean {
    if ("has" in condition) return state.carried.includes(condition.has);
    if ("pickedUp" in condition) return state.pickedUp.includes(condition.pickedUp);
    if ("gathered" in condition) return state.gathered.includes(condition.gathered);
    if ("flag" in condition) return state.flags[condition.flag] === (condition.is ?? true);
    if ("stat" in condition) return (state.stats[condition.stat] ?? 0) >= condition.atLeast;
    if ("act" in condition) return state.act === condition.act;
    if ("goal" in condition) return state.goals.includes(condition.goal);
    if ("visited" in condition) return state.visited.includes(condition.visited);
    if ("world" in condition) return condition.world === world;
    return !holds(state, condition.not, world);
}

export function allHold(state: PlayState, conditions: Condition[] | undefined, world: string | null = null): boolean {
    return (conditions ?? []).every((c) => holds(state, c, world));
}

const added = (list: string[], id: string) => (list.includes(id) ? list : [...list, id].sort());

function keyOf(state: PlayState): string {
    const sorted = (record: Record<string, unknown>) => Object.keys(record).sort().map((k) => [k, record[k]]);
    return JSON.stringify([
        state.room, state.carried, state.pickedUp, state.gathered, sorted(state.flags), sorted(state.stats),
        state.act, state.goals, state.visited, state.back, sorted(state.left),
    ]);
}

function isFinished(acts: Map<string, Act>, state: PlayState): boolean {
    const act = acts.get(state.act);
    return act !== undefined && !act.next?.length && act.goals.every((g) => state.goals.includes(g.id));
}

/** Plays the game from its start; null when it has no start room or no act to play. */
export function playGame(entries: GameObjectEntry[]): Play | null {
    const settings = objectsOf(entries, "game")[0];
    const actList = objectsOf(entries, "act");
    const content: Content = {
        start: settings?.start ?? { room: "", items: [] },
        rooms: byId(objectsOf(entries, "room")),
        worlds: objectsOf(entries, "world"),
        items: byId(objectsOf(entries, "item")),
        characters: byId(objectsOf(entries, "character")),
        acts: byId(actList),
    };
    if (!settings || !content.rooms.has(settings.start.room) || actList.length === 0) return null;
    const tracked = trackedOf(entries);
    const actEnds = new Map<string, ActEnd>();
    const player = new Player(content, tracked, actEnds);

    const start: PlayState = {
        room: settings.start.room,
        carried: [...new Set(settings.start.items)].sort(),
        pickedUp: [],
        gathered: [],
        flags: {},
        stats: Object.fromEntries(objectsOf(entries, "stat").map((s) => [s.id, tracked.stat(s.id, s.start)])),
        act: actList[0].id,
        goals: [],
        visited: tracked.visited.has(settings.start.room) ? [settings.start.room] : [],
        back: null,
        left: {},
    };
    const play: Play = { complete: true, states: [], finished: [], moves: [], actEnds };
    const index = new Map<string, number>();
    const visit = (state: PlayState) => {
        const key = keyOf(state);
        const known = index.get(key);
        if (known !== undefined) return known;
        index.set(key, play.states.length);
        play.states.push(state);
        play.finished.push(isFinished(content.acts, state));
        return play.states.length - 1;
    };
    visit(start);
    for (let at = 0; at < play.states.length; at++) {
        if (play.finished[at]) continue;
        if (play.states.length > MAX_STATES) {
            play.complete = false;
            break;
        }
        for (const { move, state } of player.movesFrom(play.states[at])) {
            const to = visit(state);
            if (to !== at) play.moves.push({ from: at, to, move });
        }
    }
    return play;
}

class Player {
    constructor(
        private readonly content: Content,
        private readonly tracked: Tracked,
        private readonly actEnds: Map<string, ActEnd>,
    ) {}

    movesFrom(state: PlayState): { move: Move; state: PlayState }[] {
        const room = this.content.rooms.get(state.room);
        if (!room) return [];
        const moves: { move: Move; state: PlayState }[] = [];
        const ran = (move: Move, effects: Effect[], onHotspot: boolean) => moves.push(...this.outcomes(state, move, effects, onHotspot, new Set()));

        room.hotspots.forEach((hotspot, h) => {
            if (!allHold(state, hotspot.presentWhen)) return;
            for (const item of [null, ...state.carried]) {
                const i = hotspot.interactions.findIndex(
                    (it) => (item === null ? it.item === undefined : it.verb === "use" && it.item === item) && allHold(state, it.when),
                );
                if (i < 0) continue;
                const interaction = hotspot.interactions[i];
                const move: Move = { kind: "room", id: room.id, path: ["hotspots", h, "interactions", i], when: interaction.when ?? [], item: interaction.item };
                ran(move, interaction.effects, true);
            }
        });
        for (const item of state.carried) {
            const onUse = this.content.items.get(item)?.onUse ?? [];
            const r = onUse.findIndex((reaction) => allHold(state, reaction.when, room.world));
            if (r >= 0) ran({ kind: "item", id: item, path: ["onUse", r], when: onUse[r].when ?? [] }, onUse[r].effects, false);
            for (const on of state.carried) {
                if (on === item) continue;
                const use = this.firstUse(state, on, item) ?? this.firstUse(state, item, on);
                if (use) ran(use.move, use.effects, false);
            }
        }
        const onStart = room.onStart ?? [];
        const s = onStart.findIndex((reaction) => allHold(state, reaction.when));
        if (s >= 0) ran({ kind: "room", id: room.id, path: ["onStart", s], when: onStart[s].when ?? [] }, onStart[s].effects, false);
        for (const world of this.content.worlds) {
            if (world.id === room.world || !this.isUnlocked(state, world)) continue;
            const place = state.left[world.id] ?? world.start;
            if (!this.content.rooms.has(place)) continue;
            const left = { ...state.left, [room.world]: state.room };
            moves.push({ move: { kind: "world", id: world.id, path: [], when: world.unlockWhen ?? [] }, state: this.arrive({ ...state, left }, place) });
        }
        return moves;
    }

    private isUnlocked(state: PlayState, world: World) {
        return world.locked === undefined || (world.unlockWhen !== undefined && allHold(state, world.unlockWhen));
    }

    /** The first of `owner`'s uses on `other` whose conditions hold. */
    private firstUse(state: PlayState, owner: string, other: string) {
        const uses = this.content.items.get(owner)?.uses ?? [];
        const j = uses.findIndex((use) => use.item === other && allHold(state, use.when));
        if (j < 0) return undefined;
        const move: Move = { kind: "item", id: owner, path: ["uses", j], when: uses[j].when ?? [] };
        return { move, effects: uses[j].effects };
    }

    /** The state after the effects, and after each conversation they start reaching its character's goal. */
    private outcomes(state: PlayState, move: Move, effects: Effect[], onHotspot: boolean, talked: Set<string>) {
        const talks: string[] = [];
        const after = effects.reduce((s, effect) => this.run(s, effect, onHotspot, talks), state);
        const results = [{ move, state: after }];
        for (const id of talks) {
            if (talked.has(id)) continue;
            const onGoal = this.content.characters.get(id)?.onGoal ?? [];
            const r = onGoal.findIndex((reaction) => allHold(after, reaction.when));
            if (r < 0) continue;
            const reached: Move = { kind: "character", id, path: ["onGoal", r], when: onGoal[r].when ?? [] };
            results.push(...this.outcomes(after, reached, onGoal[r].effects, false, new Set([...talked, id])));
        }
        return results;
    }

    private run(state: PlayState, effect: Effect, onHotspot: boolean, talks: string[]): PlayState {
        const { tracked } = this;
        if ("goTo" in effect) return this.go(state, effect.goTo);
        if ("goBack" in effect) {
            const world = this.content.worlds.find((w) => w.id === this.content.rooms.get(state.room)?.world);
            const to = state.back ?? world?.start;
            return to === undefined ? state : this.go(state, to);
        }
        if ("pickUp" in effect) {
            if (!onHotspot) return state;
            const pickedUp = tracked.pickedUp.has(effect.pickUp) ? added(state.pickedUp, effect.pickUp) : state.pickedUp;
            return { ...state, carried: added(state.carried, effect.pickUp), pickedUp };
        }
        if ("give" in effect) return { ...state, carried: added(state.carried, effect.give) };
        if ("take" in effect) return { ...state, carried: state.carried.filter((id) => id !== effect.take) };
        if ("gather" in effect) return tracked.gathered.has(effect.gather) ? { ...state, gathered: added(state.gathered, effect.gather) } : state;
        if ("set" in effect) return tracked.flags.has(effect.set) ? { ...state, flags: { ...state.flags, [effect.set]: effect.to } } : state;
        if ("changeStat" in effect) {
            const value = tracked.stat(effect.changeStat, (state.stats[effect.changeStat] ?? 0) + effect.by);
            return { ...state, stats: { ...state.stats, [effect.changeStat]: value } };
        }
        if ("reachGoal" in effect) return this.reachGoal(state, effect.reachGoal);
        if ("talk" in effect) talks.push(effect.talk);
        return state;
    }

    /** Into a room by an exit; a room the game does not have is the references' to report, and leads nowhere. */
    private go(state: PlayState, room: string): PlayState {
        if (!this.content.rooms.has(room)) return state;
        const back = !this.tracked.back || room === state.room ? state.back : state.room;
        return this.arrive({ ...state, back }, room);
    }

    private arrive(state: PlayState, room: string): PlayState {
        const visited = this.tracked.visited.has(room) ? added(state.visited, room) : state.visited;
        return { ...state, room, visited };
    }

    private reachGoal(state: PlayState, goal: string): PlayState {
        const act = this.content.acts.get(state.act);
        if (!act || !act.goals.some((g) => g.id === goal) || state.goals.includes(goal)) return state;
        const reached = { ...state, goals: added(state.goals, goal) };
        if (!act.goals.every((g) => reached.goals.includes(g.id))) return reached;
        const end = this.actEnds.get(act.id) ?? { held: new Set<string>(), taken: new Set<number>() };
        this.actEnds.set(act.id, end);
        const entries = act.next ?? [];
        entries.forEach((next, k) => (next.when ?? []).forEach((c, i) => {
            if (holds(reached, c, null)) end.held.add(`${k}:${i}`);
        }));
        const k = entries.findIndex(({ when }) => allHold(reached, when));
        if (k < 0) return reached;
        end.taken.add(k);
        return { ...reached, act: entries[k].act, goals: [] };
    }
}
