import { goalTree } from "@/lib/game/goal-tree";
import type { GameAnalysis, Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { conditionsOf, flatEffects, requiredHasItems, triggerEffects, type Trigger } from "@/lib/game/lint/triggers";
import { formatPath, type Act, type Condition, type Effect, type Goal, type Path } from "@/schemas/game-objects";

/** The stats a computed stat runs through back to itself, or null when its sum ends. */
function sumCycle(start: string, sums: ReadonlyMap<string, readonly string[]>): string[] | null {
    const walk = (id: string, path: string[]): string[] | null => {
        for (const part of sums.get(id) ?? []) {
            if (part === start) return [...path, part];
            if (path.includes(part)) continue;
            const found = walk(part, [...path, part]);
            if (found) return found;
        }
        return null;
    };
    return walk(start, [start]);
}

/** Goals that hold goals, reached by an effect of their own. */
function parentGoalsReached({ triggers, goals }: GameAnalysis, { warn }: Report) {
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if (!("reachGoal" in eff) || !goals.get(eff.reachGoal)?.goals?.length) continue;
            warn(t.entry, [...path, "reachGoal"], `${t.label}: reaches goal ${eff.reachGoal} itself, though it holds goals and is reached once they all are: was this meant for one of them?`);
        }
    }
}

/** Fame (Punland schema 1.85): only one stat says how the townsfolk notice the player. */
function fame({ entries }: GameAnalysis, { error }: Report) {
    const noticing = entries.filter((e) => e.kind === "stat" && e.object.notice !== undefined);
    for (const extra of noticing.slice(1)) error(extra, ["notice"], `only one stat says how the townsfolk notice the player, and ${noticing[0]!.object.id} does already`);
}

/** Computed stats. A stat that is the sum of others (sumOf) changes only with them, and can't add itself up. */
function computedStats({ entries, triggers, sums }: GameAnalysis, { error }: Report) {
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("changeStat" in eff && sums.has(eff.changeStat)) {
                error(t.entry, [...path, "changeStat"], `${t.label}: stat ${eff.changeStat} is the sum of ${sums.get(eff.changeStat)!.join(", ")}, so only they can change it`);
            }
            if ("compose" in eff && eff.quality !== undefined && sums.has(eff.quality)) {
                error(t.entry, [...path, "quality"], `"${eff.quality}" is the sum of other stats: raise those instead`);
            }
        }
    }
    for (const stat of entries) {
        if (stat.kind !== "stat" || !stat.object.sumOf) continue;
        const cycle = sumCycle(stat.object.id, sums);
        if (cycle) error(stat, ["sumOf"], `stat ${stat.object.id} adds itself up: ${cycle.join(" → ")}`);
    }
}

/** Rooms the player can never get to. */
function unreachableRooms({ rooms, reachedRooms }: GameAnalysis, { error }: Report) {
    for (const room of rooms) {
        if (!reachedRooms.has(room.object.id)) error(room, [], `room "${room.object.id}" can never be reached: no exit or effect leads to it from the start`);
    }
}

/** Acts: the first is the one no act leads to; an act moves on once all its goals are reached. */
function actChain({ acts, goalsReached, completes, hiddenForGood, never }: GameAnalysis, { error, warn }: Report) {
    /** The goals that keep a goal from completing, each with why: a hidden one nothing shows, or a leaf nothing reaches. */
    const blockers = (goal: Goal, path: Path): { goal: Goal; path: Path; message: string }[] => {
        if (completes(goal)) return [];
        if (hiddenForGood(goal)) return [{ goal, path: [...path, "hidden"], message: `goal ${goal.id} is hidden and nothing adds or reaches it` }];
        if (!goal.goals?.length) return [{ goal, path, message: `nothing reaches its goal ${goal.id}` }];
        return goal.goals.flatMap((child, i) => blockers(child, [...path, "goals", i]));
    };
    const actsReached = new Set<string>();
    const targeted = new Set(acts.flatMap((a) => (a.object.next ?? []).map((n) => n.act)));
    const roots = acts.filter((a) => !targeted.has(a.object.id));
    const actQueue = roots.map((a) => a.object.id);
    roots.forEach((a) => actsReached.add(a.object.id));
    const why = new Map<string, string>();
    /** Acts no goal of which is reached yet, and the acts only reachable through them. */
    const unwritten = new Set<string>();
    while (actQueue.length) {
        const id = actQueue.shift();
        const act = acts.find((a) => a.object.id === id);
        if (!act) continue;
        const stuck = act.object.goals.flatMap((goal, i) => blockers(goal, ["goals", i]));
        if (stuck.length) {
            // No goal of it is reached by anything: the act is not written yet, and neither is what follows it.
            if (goalTree(act.object.goals).every((p) => !goalsReached.has(p.goal.id))) {
                warn(act, ["goals"], `act "${act.object.id}" is not written yet: nothing reaches any of its goals`);
                unwritten.add(act.object.id);
                (act.object.next ?? []).forEach((n) => why.set(n.act, `act "${act.object.id}" is not written yet`));
                continue;
            }
            for (const { path, message } of stuck) error(act, path, `act "${act.object.id}" can never end: ${message}`);
            (act.object.next ?? []).forEach((n) => why.set(n.act, `act "${act.object.id}" never ends (goal ${stuck[0].goal.id})`));
            continue;
        }
        for (const next of act.object.next ?? []) {
            const blocked = (next.when ?? []).map(never).find((r) => r !== null);
            if (blocked) {
                if (!why.has(next.act)) why.set(next.act, blocked);
                continue;
            }
            if (!actsReached.has(next.act)) {
                actsReached.add(next.act);
                actQueue.push(next.act);
            }
        }
    }
    // Acts after an unwritten act wait for it: a warning, not an error, however far down the chain.
    for (let grew = true; grew; ) {
        grew = false;
        for (const act of acts) {
            const id = act.object.id;
            if (actsReached.has(id) || unwritten.has(id)) continue;
            const leadsHere = acts.filter((a) => (a.object.next ?? []).some((n) => n.act === id));
            if (leadsHere.length > 0 && leadsHere.every((a) => unwritten.has(a.object.id))) {
                unwritten.add(id);
                grew = true;
            }
        }
    }
    for (const act of acts) {
        if (actsReached.has(act.object.id)) continue;
        const final = !(act.object as Act).next?.length;
        const from = acts.find((a) => (a.object.next ?? []).some((n) => n.act === act.object.id));
        if (unwritten.has(act.object.id)) {
            warn(act, [], `${final ? "ending" : "act"} "${act.object.id}" waits for an act that is not written yet`);
            continue;
        }
        const reason = why.get(act.object.id) ?? (from ? `act "${from.object.id}", which leads to it, is never reached` : "no act leads to it");
        error(act, [], `${final ? "ending" : "act"} "${act.object.id}" can never be reached: ${reason}`);
    }
}

/** Puzzles that can never be solved. */
function puzzles({ entries, never }: GameAnalysis, { error }: Report) {
    for (const puzzle of entries) {
        if (puzzle.kind !== "puzzle") continue;
        const blocked = [...puzzle.object.requires, puzzle.object.solvedWhen].map(never).find((r) => r !== null);
        if (blocked) error(puzzle, ["solvedWhen"], `puzzle "${puzzle.object.id}" can never be solved: ${blocked}`);
    }
}

/** Softlocks: an item taken for good before something else needs it. */
function softlocks({ triggers, allEffects, within, showsGoal }: GameAnalysis, { error }: Report) {
    const regained = (item: string) => allEffects.some((e) => ("give" in e && e.give === item) || ("pickUp" in e && e.pickUp === item));
    // Wearing an item needs it carried: a take takes it off first.
    const needs = (t: Trigger, item: string) => t.uses === item || t.when.some((c) => ("has" in c && c.has === item) || ("wearing" in c && c.wearing === item));
    const after = (later: Trigger, earlier: Trigger) =>
        later.when.some((c) =>
            flatEffects(earlier.effects).some(
                (e) =>
                    ("goal" in c && "reachGoal" in e && within(c.goal, e.reachGoal)) ||
                    ("shown" in c && showsGoal(e, c.shown)) ||
                    ("flag" in c && "set" in e && e.set === c.flag && (c.is === undefined || c.is === e.to)),
            ),
        );
    for (const taker of triggers) {
        for (const { effect: eff, path } of triggerEffects(taker)) {
            if (!("take" in eff) || regained(eff.take)) continue;
            const item = eff.take;
            // An item combination consumes its own parts: that is its last use.
            if (taker.entry.kind === "item" && (taker.uses === item || taker.entry.object.id === item)) continue;
            for (const other of triggers) {
                if (other === taker || !needs(other, item) || after(taker, other)) continue;
                error(
                    taker.entry,
                    [...path, "take"],
                    `"${taker.label}" takes ${item}, and can run before "${other.label}" needs it`,
                    [{ object: other.object, field: formatPath(other.path, other.entry.object) }],
                );
            }
        }
    }
}

/** Flags nothing reads and items nothing needs. */
function unused({ entries, triggers, weeksEntry, flagValues, worn }: GameAnalysis, { warn }: Report) {
    const conditions = conditionsOf(entries);
    const weeksGateFlags = weeksEntry
        ? [
              ...("flag" in weeksEntry.object.from ? [weeksEntry.object.from.flag] : []),
              ...(weeksEntry.object.until && "flag" in weeksEntry.object.until ? [weeksEntry.object.until.flag] : []),
          ]
        : [];
    const flagsRead = new Set([
        ...conditions.flatMap((c) => ("flag" in c ? [c.flag] : "ago" in c && "flag" in c.ago ? [c.ago.flag] : [])),
        ...weeksGateFlags,
    ]);
    for (const entry of entries) {
        if (entry.kind === "flag" && flagValues.has(entry.object.id) && !flagsRead.has(entry.object.id)) {
            warn(entry, [], `flag "${entry.object.id}" is set but nothing reads it`);
        }
    }
    const itemsNeeded = new Set<string>([
        ...triggers.flatMap((t) => (t.uses ? [t.uses] : [])),
        ...conditions.flatMap((c) => ("has" in c ? [c.has] : "wearing" in c ? [c.wearing] : "pickedUp" in c ? [c.pickedUp] : [])),
        // Items shown to fulfill a character deal count as used (schema 1.47).
        ...entries.flatMap((e) => (e.kind === "character" ? (e.object.deals ?? []).flatMap((d) => d.show ?? []) : [])),
        // An item the player puts on changes how they look: that is a use.
        ...worn,
    ]);
    for (const entry of entries) {
        if (entry.kind !== "item") continue;
        const usable = (entry.object.uses?.length ?? 0) > 0 || (entry.object.onUse?.length ?? 0) > 0;
        if (!usable && !itemsNeeded.has(entry.object.id)) warn(entry, [], `item "${entry.object.id}" has no use: nothing needs it and it does nothing`);
    }
}

/**
 * Wearing (Punland schema 1.36): a wear of an item the player never carries, or a takeOff of one
 * nothing puts on, does nothing. Annie does not know the player model's nodes, so whether it has a
 * worn_<item> node to draw is not checked here.
 */
function wearing({ triggers, obtainable, worn }: GameAnalysis, { warn }: Report) {
    for (const t of triggers) {
        for (const { effect: eff, path } of triggerEffects(t)) {
            if ("wear" in eff && !obtainable.has(eff.wear)) {
                warn(t.entry, [...path, "wear"], `"${t.label}" puts on ${eff.wear}, which the player can never get, so it does nothing`);
            }
            if ("takeOff" in eff && !worn.has(eff.takeOff)) {
                warn(t.entry, [...path, "takeOff"], `"${t.label}" takes off ${eff.takeOff}, which nothing puts on, so it does nothing`);
            }
        }
    }
}

const isProgressionEffect = (eff: Effect): boolean =>
    "reachGoal" in eff ||
    "addGoal" in eff ||
    "set" in eff ||
    "learn" in eff ||
    "startDay" in eff ||
    "endDay" in eff ||
    "goTo" in eff ||
    "join" in eff ||
    "leave" in eff ||
    "changeStat" in eff ||
    "give" in eff;

/** Reports the progression triggers of characters that need the AI, and gives the others, each as `character/index`. */
function offlineCharacterTriggersOf({ entries, allEffects }: GameAnalysis, { error }: Report): Set<string> {
    const takenItems = new Set<string>(allEffects.flatMap((eff) => ("take" in eff ? [eff.take] : [])));
    const offlineCharacterTriggers = new Set<string>();
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
            const effects = trigger.onFire.flatMap((r) => flatEffects(r.effects));
            const isProgression = effects.some(isProgressionEffect);
            const hasAsk = typeof trigger.ask === "string" && trigger.ask.trim().length > 0;
            const hasGive = effects.some((eff) => "give" in eff);
            const hasUseItem = trigger.useItem !== undefined;
            let passesOffline = true;
            if (isProgression) {
                if (!hasAsk && !hasGive && !hasUseItem) {
                    passesOffline = false;
                    error(
                        entry,
                        ["triggers", tIndex],
                        `trigger "${trigger.id}" advances the story but has no offline path: add "ask", "useItem", or a "give" effect`,
                    );
                } else if (!hasAsk && !hasGive && hasUseItem && takenItems.has(trigger.useItem!)) {
                    if (!requiredHasItems(trigger.when).includes(trigger.useItem!)) {
                        passesOffline = false;
                        error(
                            entry,
                            ["triggers", tIndex, "useItem"],
                            `trigger "${trigger.id}" relies on consumable useItem "${trigger.useItem}" without requiring it in "when" or providing an offline "ask" fallback`,
                        );
                    }
                }
            }
            if (passesOffline) offlineCharacterTriggers.add(`${entry.object.id}/${tIndex}`);
        });
    }
    return offlineCharacterTriggers;
}

/** The goals effects reach without the AI, given the character triggers that run without it. */
function offlineGoalsOf({ entries, triggers, acts, goals, knowledge, givers }: GameAnalysis, offlineCharacterTriggers: ReadonlySet<string>): Set<string> {
    const offlineGoalsReached = new Set<string>();
    const offlineLearned = new Set<string>();
    const offlineAsked = new Set<string>();
    const recordOfflineEffects = (effects: readonly Effect[]): boolean => {
        let grew = false;
        for (const eff of flatEffects(effects)) {
            if ("reachGoal" in eff && !offlineGoalsReached.has(eff.reachGoal)) {
                offlineGoalsReached.add(eff.reachGoal);
                grew = true;
            }
            if ("learn" in eff && !offlineLearned.has(eff.learn)) {
                offlineLearned.add(eff.learn);
                grew = true;
            }
            if ("ask" in eff && !offlineAsked.has(eff.ask)) {
                offlineAsked.add(eff.ask);
                grew = true;
            }
        }
        return grew;
    };
    for (const t of triggers) {
        if (t.entry.kind === "knowledge") continue;
        if (t.entry.kind === "act" && t.path[0] !== "onStart") continue;
        if (t.entry.kind === "character" && t.path[0] === "triggers") {
            if (!offlineCharacterTriggers.has(`${t.entry.object.id}/${String(t.path[1])}`)) continue;
        }
        recordOfflineEffects(t.effects);
    }
    const questionsById = new Map(entries.flatMap((e) => (e.kind === "question" ? [[e.object.id, e.object] as const] : [])));
    const completesOffline = (goal: Goal): boolean =>
        offlineGoalsReached.has(goal.id) || (!!goal.goals?.length && goal.goals.every(completesOffline));
    const appliedOfflineGoalOnReach = new Set<string>();
    const appliedOfflineKnowledge = new Set<string>();
    for (let grew = true; grew; ) {
        grew = false;
        for (const act of acts) {
            for (const { goal } of goalTree(act.object.goals)) {
                if (appliedOfflineGoalOnReach.has(goal.id) || !completesOffline(goal)) continue;
                appliedOfflineGoalOnReach.add(goal.id);
                for (const r of goal.onReach ?? []) {
                    if (recordOfflineEffects(r.effects)) grew = true;
                }
            }
        }
        for (const entry of knowledge) {
            const k = entry.object;
            if (appliedOfflineKnowledge.has(k.id)) continue;
            const openableAnswer = (k.answers ?? []).some((ansId) => {
                const q = questionsById.get(ansId);
                if (q) return q.opensWhen !== undefined || offlineAsked.has(q.id);
                const g = goals.get(ansId);
                return g !== undefined && g.ask !== false;
            });
            const reachableOffline =
                offlineLearned.has(k.id) ||
                (givers(k).length > 0 && ((k.useItems?.length ?? 0) > 0 || openableAnswer));
            if (!reachableOffline) continue;
            appliedOfflineKnowledge.add(k.id);
            if (recordOfflineEffects(k.effects ?? [])) grew = true;
        }
    }
    return offlineGoalsReached;
}

/**
 * Offline navigability (Punland schema 1.90): every progression character trigger and every act's leaf
 * goals must be reachable without the AI.
 */
function offlinePaths(analysis: GameAnalysis, report: Report) {
    const { acts, goalsReached, hiddenForGood } = analysis;
    const offlineGoalsReached = offlineGoalsOf(analysis, offlineCharacterTriggersOf(analysis, report));
    for (const act of acts) {
        for (const { goal, path } of goalTree(act.object.goals)) {
            if (goal.goals?.length) continue;
            if (!goalsReached.has(goal.id) || hiddenForGood(goal)) continue;
            if (!offlineGoalsReached.has(goal.id)) {
                report.error(act, path, `goal "${goal.id}" has no offline path to reach it`);
            }
        }
    }
}

/** Watches. A repeating watch whose effects change what its own condition reads may fire again and again. */
function watches({ entries }: GameAnalysis, { warn }: Report) {
    for (const entry of entries) {
        if (entry.kind !== "watch" || !entry.object.repeat) continue;
        const reads = new Set(entry.object.when.flatMap(function read(c: Condition): string[] {
            if ("not" in c) return read(c.not);
            if ("any" in c) return c.any.flatMap(read);
            if ("flag" in c) return [`flag ${c.flag}`];
            if ("stat" in c) return [`stat ${c.stat}`, ...(typeof c.atLeast === "object" ? [`stat ${c.atLeast.stat}`] : [])];
            if ("highest" in c) return c.among.map((id) => `stat ${id}`);
            if ("ago" in c) {
                return [
                    ...("flag" in c.ago ? [`flag ${c.ago.flag}`] : []),
                    ...(c.of !== undefined && c.of !== "week" && c.of !== "day" ? [`stat ${c.of}`] : []),
                ];
            }
            return [];
        }));
        entry.object.effects.forEach((eff, i) => {
            const changes = "set" in eff ? `flag ${eff.set}` : "changeStat" in eff ? `stat ${eff.changeStat}` : null;
            if (changes && reads.has(changes)) {
                warn(entry, ["effects", i], `watch ${entry.object.id} repeats and changes ${changes}, which its own condition reads, so it may fire again and again`);
            }
        });
    }
}

export const progressRules: Rule[] = [parentGoalsReached, fame, computedStats, unreachableRooms, actChain, puzzles, softlocks, unused, wearing, offlinePaths, watches];
