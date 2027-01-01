import { goalTree } from "@/lib/game/goal-tree";
import { refOf, type ObjectRef } from "@/lib/game/lint/finding";
import { nodeConditionsOf, nodeEffectsOf } from "@/lib/game/references";
import { isDirectorPersonality, type Condition, type Effect, type GameObjectEntry, type Path, type WeekGate } from "@/schemas/game-objects";

type Reaction = { when?: Condition[]; effects: Effect[] };

/** A place in the game where effects run: an interaction, a reaction, an outcome… */
export interface Trigger {
    object: ObjectRef;
    entry: GameObjectEntry;
    path: Path;
    /** The room the trigger is in, if it is in one. */
    room?: string;
    when: Condition[];
    effects: Effect[];
    /** The item a use interaction uses, or an item combination's other item. */
    uses?: string;
    /** The hotspot the trigger belongs to, for messages. */
    label: string;
}

const conditionKey = (c: Condition): string =>
    "not" in c ? `not ${conditionKey(c.not)}` : JSON.stringify(Object.entries(c).sort(([a], [b]) => a.localeCompare(b)));

/** Whether two conditions can never both hold: one negates the other, or they want one flag at different values. */
const contradicts = (a: Condition, b: Condition): boolean =>
    ("not" in a && conditionKey(a.not) === conditionKey(b)) ||
    ("not" in b && conditionKey(b.not) === conditionKey(a)) ||
    ("flag" in a && "flag" in b && a.flag === b.flag && a.is !== undefined && b.is !== undefined && a.is !== b.is);

/** Whether two lists of conditions, each true when all of its conditions are, can never both be true. */
export const neverBoth = (a: Condition[], b: Condition[]) => a.some((x) => b.some((y) => contradicts(x, y)));

/** The path of a trigger's `i`th effect: a character's onQuit and an act's onStart hold their effects directly. */
const effectPath = (t: Trigger, i: number): Path => (t.path.at(-1) === "onQuit" || t.path.at(-1) === "onStart" ? [...t.path, i] : [...t.path, "effects", i]);

/** All effects in `effects`, including any nested `compose.onWritten`, `connect.onSolved` and `prompt` option effects, in execution order. */
export function flatEffects(effects: readonly Effect[]): Effect[] {
    const out: Effect[] = [];
    for (const eff of effects) {
        out.push(eff);
        if ("compose" in eff && eff.onWritten) out.push(...flatEffects(eff.onWritten));
        if ("connect" in eff && eff.onSolved) out.push(...flatEffects(eff.onSolved));
        if ("prompt" in eff) for (const option of eff.options) out.push(...flatEffects(option.effects));
    }
    return out;
}

/** Each effect in a trigger with its full path, including nested `compose.onWritten` effects. */
export function triggerEffects(t: Trigger): { effect: Effect; path: Path }[] {
    const out: { effect: Effect; path: Path }[] = [];
    const walk = (effects: readonly Effect[], pathAt: (i: number) => Path) => {
        effects.forEach((effect, i) => {
            const path = pathAt(i);
            out.push({ effect, path });
            if ("compose" in effect && effect.onWritten) {
                walk(effect.onWritten, (j) => [...path, "onWritten", j]);
            }
            if ("connect" in effect && effect.onSolved) {
                walk(effect.onSolved, (j) => [...path, "onSolved", j]);
            }
            if ("prompt" in effect) {
                effect.options.forEach((option, o) => walk(option.effects, (j) => [...path, "options", o, "effects", j]));
            }
        });
    };
    walk(t.effects, (i) => effectPath(t, i));
    return out;
}

/** The goals effects reach. */
export const reachedBy = (effects: readonly Effect[]) =>
    flatEffects(effects).flatMap((eff) => ("reachGoal" in eff ? [eff.reachGoal] : []));

/** What holds when a band member quits: their one stay condition fails; with several, which one fails is unknown, so nothing is assumed. */
const quitWhen = (stays: Condition[] | undefined): Condition[] => (stays?.length === 1 ? ["not" in stays[0] ? stays[0].not : { not: stays[0] }] : []);

export function triggersOf(entry: GameObjectEntry): Trigger[] {
    const object = refOf(entry);
    const reactions = (list: Reaction[] | undefined, path: Path, label: string, room?: string): Trigger[] =>
        (list ?? []).map((r, i) => ({ object, entry, path: [...path, i], room, when: r.when ?? [], effects: r.effects, label }));
    switch (entry.kind) {
        case "room": {
            const room = entry.object;
            return [
                ...room.hotspots.flatMap((hotspot, h) =>
                    hotspot.interactions.map((interaction, i): Trigger => ({
                        object,
                        entry,
                        path: ["hotspots", h, "interactions", i],
                        room: room.id,
                        when: [...(hotspot.presentWhen ?? []), ...(interaction.when ?? [])],
                        effects: interaction.effects,
                        uses: interaction.item,
                        label: hotspot.id,
                    })),
                ),
                ...reactions(room.onStart, ["onStart"], `${room.id} on entering`, room.id),
            ];
        }
        case "item":
            return [
                ...(entry.object.uses ?? []).map((use, i): Trigger => ({
                    object,
                    entry,
                    path: ["uses", i],
                    when: use.when ?? [],
                    effects: use.effects,
                    uses: use.item,
                    label: `${entry.object.id} with ${use.item}`,
                })),
                ...reactions(entry.object.onUse, ["onUse"], `using ${entry.object.id}`),
            ];
        case "world":
            return reactions(entry.object.press, ["press"], `pressing ${entry.object.id}`);
        case "watch":
            return [{ object, entry, path: [], when: entry.object.when, effects: entry.object.effects, label: `watch ${entry.object.id}` }];
        case "character":
            return [
                // onQuit runs once stays stops holding: with one condition that is its negation; with several, any of them failing, which no list says.
                ...(entry.object.onQuit ? [{ object, entry, path: ["onQuit"], when: quitWhen(entry.object.stays), effects: entry.object.onQuit, label: `${entry.object.id} quitting` }] : []),
                ...(entry.object.triggers ?? []).flatMap((trigger, t) =>
                    trigger.onFire.map((r, i): Trigger => ({
                        object,
                        entry,
                        path: ["triggers", t, "onFire", i],
                        when: [...(trigger.when ?? []), ...(r.when ?? [])],
                        effects: r.effects,
                        label: `${entry.object.id} trigger ${trigger.id}`,
                    })),
                ),
                ...(entry.object.deals ?? []).flatMap((deal, d): Trigger[] => [
                    ...(deal.reveal
                        ? [
                              {
                                  object,
                                  entry,
                                  path: ["deals", d, "reveal"] as Path,
                                  when: [...(deal.when ?? []), ...(deal.reveal.when ?? [])],
                                  effects: deal.reveal.effects,
                                  label: `${entry.object.id} deal ${deal.id} reveal`,
                              },
                          ]
                        : []),
                    {
                        object,
                        entry,
                        path: ["deals", d, "gives"] as Path,
                        when: [...(deal.when ?? []), ...(deal.requires ?? [])],
                        effects: deal.gives.effects,
                        label: `${entry.object.id} deal ${deal.id}`,
                    },
                ]),
            ];
        case "weeks":
            return [
                ...reactions(entry.object.onClose, ["onClose"], "closing the week"),
                ...reactions(entry.object.day?.onEnd, ["day", "onEnd"], "ending the day"),
                ...reactions(entry.object.day?.onMorning, ["day", "onMorning"], "next morning"),
                ...reactions(entry.object.day?.startWith, ["day", "startWith"], "starting day 1"),
                ...reactions(entry.object.day?.eve?.onArrive, ["day", "eve", "onArrive"], "the eve before show night"),
            ];
        case "puzzle":
            // Puzzles are Annie-only planning objects that bundle.ts never emits, so they do not act in the game.
            return [];
        case "act":
            // What reaching a goal does runs once the goal is reached, wherever that happens; what
            // starting the act does, once the act begins.
            return [
                ...(entry.object.onStart ? [{ object, entry, path: ["onStart"], when: [], effects: entry.object.onStart, label: `act ${entry.object.id} starting` }] : []),
                ...goalTree(entry.object.goals).flatMap(({ goal, path }) =>
                    reactions(goal.onReach, [...path, "onReach"], `reaching goal ${goal.id}`),
                ),
            ];
        case "conversation":
            return entry.object.nodes.flatMap((node, n) =>
                nodeEffectsOf(node).map(({ effects, path }): Trigger => ({ object, entry, path: ["nodes", n, ...path], when: [], effects, label: `${entry.object.id} ${node.id}` })),
            );
        case "knowledge":
            // What learning it does runs once a character gives it.
            return [{ object, entry, path: [], when: [], effects: entry.object.effects ?? [], label: `learning ${entry.object.id}` }];
        default:
            return [];
    }
}

/** Every condition in objects the export emits. */
export function conditionsOf(entries: GameObjectEntry[]): Condition[] {
    const out: Condition[] = [];
    const walk = (c: Condition) => {
        out.push(c);
        if ("not" in c) walk(c.not);
        if ("any" in c) c.any.forEach(walk);
    };
    for (const entry of entries) {
        for (const t of triggersOf(entry)) t.when.forEach(walk);
        if (entry.kind === "game") (entry.object.says ?? []).flatMap((s) => s.when ?? []).forEach(walk);
        if (entry.kind === "act") (entry.object.next ?? []).forEach((n) => (n.when ?? []).forEach(walk));
        if (entry.kind === "world") [...(entry.object.unlockWhen ?? []), ...(entry.object.press ?? []).flatMap((r) => r.when ?? [])].forEach(walk);
        if (entry.kind === "question") [...(entry.object.opensWhen ?? []), ...(entry.object.closesWhen ?? [])].forEach(walk);
        if (entry.kind === "character") {
            [
                ...(entry.object.situation ?? []).flatMap((s) => s.when ?? []),
                ...(entry.object.goals ?? []).flatMap((g) => g.when ?? []),
                ...(entry.object.stays ?? []),
                ...(entry.object.triggers ?? []).flatMap((t) => (t.notYet ?? []).flatMap((ny) => ny.when ?? [])),
                ...(entry.object.deals ?? []).flatMap((d) => [
                    ...(d.when ?? []),
                    ...(d.reveal?.when ?? []),
                    ...(d.requires ?? []),
                    ...(d.notYet ?? []).flatMap((ny) => ny.when ?? []),
                ]),
                ...(isDirectorPersonality(entry.object.personality) ? (entry.object.personality.happyWhen ?? []) : []),
            ].forEach(walk);
        }
        if (entry.kind === "weeks") {
            (entry.object.director?.recruitable ?? []).forEach((r) => (r.when ?? []).forEach(walk));
        }
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h) => (h.presentWhen ?? []).forEach(walk));
            (entry.object.props ?? []).forEach((p) => (p.presentWhen ?? []).forEach(walk));
            (entry.object.hints ?? []).forEach((h) => (h.when ?? []).forEach(walk));
            [...(entry.object.calls ?? []), ...(entry.object.chatter ?? []), ...(entry.object.creeps ?? []), ...(entry.object.follows ?? [])].forEach((c) => (c.when ?? []).forEach(walk));
        }
        if (entry.kind === "conversation") entry.object.nodes.flatMap(nodeConditionsOf).forEach(({ when }) => (when ?? []).forEach(walk));
        if (entry.kind === "ranking") entry.object.entries.forEach((e) => e.score.forEach((row) => (row.when ?? []).forEach(walk)));
    }
    return out;
}

/** Whether `when` conditions allow `actId` to be active (Punland #594 `whenAllowsAct`). */
export function whenAllowsAct(when: readonly Condition[] | undefined, actId: string): boolean {
    const allows = (c: Condition): boolean => {
        if ("act" in c) return c.act === actId;
        if ("not" in c) return "act" in c.not ? c.not.act !== actId : true;
        return true;
    };
    return (when ?? []).every(allows);
}

/** Whether a `repeat: true` deal is gated by `requires` or a non-act condition in `when` (Punland #594). */
export function hasRepeatGate(when: readonly Condition[] | undefined, requires: readonly Condition[] | undefined): boolean {
    if (requires !== undefined && requires.length > 0) return true;
    const isActOnly = (c: Condition): boolean => ("act" in c ? true : "not" in c ? isActOnly(c.not) : "any" in c ? c.any.every(isActOnly) : false);
    return (when ?? []).some((c) => !isActOnly(c));
}

/** Item ids positively required via `has` in `conditions` (skipping `not`, matching Punland #594). */
export function requiredHasItems(list: readonly Condition[] | undefined): string[] {
    if (!list) return [];
    return list.flatMap((c) => ("has" in c ? [c.has] : []));
}

/** Item ids positively required via `has` or `wearing` in `conditions` (skipping `not`, recursing into `any`). */
export function positiveConditionItems(list: readonly Condition[] | undefined): string[] {
    if (!list) return [];
    const walk = (c: Condition): string[] => {
        if ("has" in c) return [c.has];
        if ("wearing" in c) return [c.wearing];
        if ("any" in c) return c.any.flatMap(walk);
        return [];
    };
    return list.flatMap(walk);
}

/** Whether two lists of conditions could hold at once. Unlike `neverBoth`, takes two different acts as exclusive. */
export function canCoincide(a: Condition[], b: Condition[]): boolean {
    const actsAllowed = (from: Condition[], to: Condition[]) => from.every((c) => !("act" in c) || whenAllowsAct(to, c.act));
    return !neverBoth(a, b) && actsAllowed(a, b) && actsAllowed(b, a);
}

/** Whether a condition always holds while weeks are active (Punland #593 / #605 `alwaysHoldsDuringWeek`). */
export function alwaysHoldsDuringWeek(when: readonly Condition[] | undefined, from: WeekGate, until?: WeekGate): boolean {
    const holds = (c: Condition): boolean => {
        if ("act" in c) return "act" in from && c.act === from.act;
        if ("flag" in c) return "flag" in from && c.flag === from.flag && (c.is === undefined || c.is === true);
        if ("week" in c) return (c.week.atLeast ?? 0) <= 1 && c.week.atMost === undefined;
        if ("day" in c) return (c.day.atLeast ?? 0) === 0 && c.day.atMost === undefined;
        if ("not" in c) {
            if (!until) return false;
            if ("act" in until && "act" in c.not) return c.not.act === until.act;
            if ("flag" in until && "flag" in c.not) return c.not.flag === until.flag && (c.not.is === undefined || c.not.is === true);
            return false;
        }
        if ("any" in c) return c.any.some(holds);
        return false;
    };
    return !when || when.length === 0 || when.every(holds);
}
