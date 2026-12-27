import { goalTree } from "@/lib/game/goal-tree";
import type { GameAnalysis, Rule } from "@/lib/game/lint/analysis";
import type { Report } from "@/lib/game/lint/finding";
import { canCoincide, flatEffects, hasRepeatGate, positiveConditionItems, reachedBy, requiredHasItems, whenAllowsAct, type Trigger } from "@/lib/game/lint/triggers";
import { CHOICE_TOKEN, type Condition, type Effect, type GameObjectEntry, type HintStep, type Path } from "@/schemas/game-objects";

/** Case-insensitive whole-phrase match for an item name inside qualities prose (Punland #594). */
function mentionsName(text: string, name: string): boolean {
    const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "i").test(text);
}

const COMMON_WORDS = new Set("a an and the of for to in on at with by from my your his her its".split(" "));

/** The words of a name that could give away what it names: "Mane" and "string" of "Mane string". */
const distinctiveWords = (name: string): string[] => name.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 && !COMMON_WORDS.has(word.toLowerCase()));

/** What a deal and a trigger can both bring about, in words, each with the object it is about. */
function outcomesOf(effects: readonly Effect[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const eff of flatEffects(effects)) {
        if ("reachGoal" in eff) out.set(`reaches goal ${eff.reachGoal}`, `goal:${eff.reachGoal}`);
        if ("give" in eff) out.set(`gives ${eff.give}`, `item:${eff.give}`);
        if ("join" in eff) out.set(`adds ${eff.join} to the band`, `character:${eff.join}`);
        if ("set" in eff) out.set(`sets flag ${eff.set} to ${String(eff.to)}`, `flag:${eff.set}`);
    }
    return out;
}

/** Whether a condition names one of the objects `outcomesOf` gives, in its `not` and `any` too. */
function namesOutcome(c: Condition, about: ReadonlySet<string>): boolean {
    if ("not" in c) return namesOutcome(c.not, about);
    if ("any" in c) return c.any.some((sub) => namesOutcome(sub, about));
    if ("goal" in c) return about.has(`goal:${c.goal}`);
    if ("shown" in c) return about.has(`goal:${c.shown}`);
    if ("flag" in c) return about.has(`flag:${c.flag}`);
    if ("has" in c) return about.has(`item:${c.has}`);
    if ("wearing" in c) return about.has(`item:${c.wearing}`);
    if ("pickedUp" in c) return about.has(`item:${c.pickedUp}`);
    if ("inBand" in c) return about.has(`character:${c.inBand}`);
    return false;
}

/** Finds the items a goal is solved with: used, required, shown, or useItem-bound by the rules, deals, triggers, knowledge and outcomes that reach it. */
function solutionItemsByGoal({ entries, triggers, goals }: GameAnalysis): (goalId: string) => Set<string> {
    const directGoalItems = new Map<string, Set<string>>();
    const addGoalItems = (goalId: string, itemIds: Iterable<string>) => {
        let bucket = directGoalItems.get(goalId);
        if (!bucket) {
            bucket = new Set<string>();
            directGoalItems.set(goalId, bucket);
        }
        for (const id of itemIds) bucket.add(id);
    };
    for (const t of triggers) {
        const hitGoals = reachedBy(t.effects);
        if (hitGoals.length === 0) continue;
        const used = [
            ...(t.uses ? [t.uses] : []),
            ...(t.entry.kind === "item" ? [t.entry.object.id] : []),
            ...positiveConditionItems(t.when),
        ];
        if (used.length > 0) for (const gId of hitGoals) addGoalItems(gId, used);
    }
    for (const entry of entries) {
        if (entry.kind === "character") {
            for (const trigger of entry.object.triggers ?? []) {
                if (!trigger.useItem) continue;
                const hitGoals = trigger.onFire.flatMap((r) => reachedBy(r.effects));
                for (const gId of hitGoals) addGoalItems(gId, [trigger.useItem]);
            }
            for (const deal of entry.object.deals ?? []) {
                const dealItems = [...(deal.show ?? []), ...positiveConditionItems(deal.requires)];
                if (dealItems.length === 0) continue;
                const hitGoals = new Set([...(deal.reaches ? [deal.reaches] : []), ...reachedBy(deal.gives.effects)]);
                for (const gId of hitGoals) addGoalItems(gId, dealItems);
            }
        } else if (entry.kind === "knowledge" && (entry.object.useItems?.length ?? 0) > 0) {
            for (const gId of reachedBy(entry.object.effects ?? [])) addGoalItems(gId, entry.object.useItems!);
        } else if (entry.kind === "conversation") {
            for (const node of entry.object.nodes) {
                if (node.type !== "improv") continue;
                for (const outcome of node.outcomes) {
                    const hitGoals = reachedBy(outcome.effects);
                    if (hitGoals.length === 0) continue;
                    const used = [...(outcome.useItem ? [outcome.useItem] : []), ...positiveConditionItems(outcome.requires)];
                    if (used.length > 0) for (const gId of hitGoals) addGoalItems(gId, used);
                }
            }
        }
    }
    const goalSolutionItems = (goalId: string): Set<string> => {
        const goal = goals.get(goalId);
        const idsForGoal = new Set<string>();
        const members = goal ? goalTree([goal]).map((p) => p.goal.id) : [goalId];
        for (const id of members) {
            for (const itemId of directGoalItems.get(id) ?? []) idsForGoal.add(itemId);
        }
        return idsForGoal;
    };
    return goalSolutionItems;
}

/** Deals (Punland schema 1.47, #594). */
function deals({ entries, itemNames }: GameAnalysis, { error, warn }: Report) {
    const goalActMap = new Map(
        entries.flatMap((e) => (e.kind === "act" ? goalTree(e.object.goals).map(({ goal }) => [goal.id, e.object.id] as const) : [])),
    );
    // A word that is also in a character's name may mean them, so it names no item.
    const characterWords = new Set(entries.flatMap((e) => (e.kind === "character" ? distinctiveWords(e.object.name) : [])).map((word) => word.toLowerCase()));
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.deals ?? []).forEach((deal, dIndex) => {
            if (deal.reaches !== undefined) {
                const goalAct = goalActMap.get(deal.reaches);
                if (goalAct !== undefined && !whenAllowsAct(deal.when, goalAct)) {
                    error(entry, ["deals", dIndex, "reaches"], `is a goal of act "${goalAct}", which this deal's when does not allow`);
                }
            }
            const forbiddenIds = new Set<string>([...(deal.show ?? []), ...requiredHasItems(deal.requires)]);
            const forbiddenNames = [...forbiddenIds]
                .map((id) => itemNames.get(id))
                .filter((name): name is string => name !== undefined && name.trim().length > 0);
            const checkQualities = (path: Path, text: string) => {
                if (/\d/.test(text)) {
                    error(entry, path, "must not contain digits; describe what is needed in qualities, never numbers");
                }
                for (const itemName of forbiddenNames) {
                    if (mentionsName(text, itemName)) {
                        error(entry, path, `names item "${itemName}"; describe what is needed in qualities, never the item`);
                        continue;
                    }
                    const word = distinctiveWords(itemName).find((w) => !characterWords.has(w.toLowerCase()) && mentionsName(text, w));
                    if (word) warn(entry, path, `uses "${word}" from the name of item "${itemName}"; describe what is needed in qualities, never the item`);
                }
            };
            checkQualities(["deals", dIndex, "asks"], deal.asks);
            (deal.notYet ?? []).forEach((ny, nIndex) => checkQualities(["deals", dIndex, "notYet", nIndex, "text"], ny.text));
            if (deal.choose !== undefined && (entry.object.plays?.length ?? 0) === 0) {
                error(entry, ["deals", dIndex, "choose"], `character "${entry.object.id}" has no plays to choose from`);
            }
            if (deal.choose !== undefined && !deal.gives.effects.some((eff) => "join" in eff && eff.as === CHOICE_TOKEN)) {
                warn(entry, ["deals", dIndex, "choose"], `never uses "${CHOICE_TOKEN}" in gives.effects`);
            }
            if (deal.repeat === true && !hasRepeatGate(deal.when, deal.requires)) {
                warn(entry, ["deals", dIndex, "repeat"], "has no gate (requires or a non-act condition in when); it would be given every turn");
            }
            // A trigger from before deals that still does what the deal now does.
            const dealOutcomes = outcomesOf([...(deal.reaches ? [{ reachGoal: deal.reaches }] : []), ...deal.gives.effects]);
            (entry.object.triggers ?? []).forEach((trigger, tIndex) => {
                const alongside = trigger.onFire.filter((r) => canCoincide([...(trigger.when ?? []), ...(r.when ?? [])], deal.when ?? []));
                const shared = [...outcomesOf(alongside.flatMap((r) => r.effects))].filter(([outcome]) => dealOutcomes.has(outcome));
                if (shared.length === 0) return;
                const about = new Set(shared.map(([, object]) => object));
                const briefs = (entry.object.briefs ?? []).flatMap((brief, b) => ((brief.when ?? []).some((c) => namesOutcome(c, about)) ? [`briefs[${b}]`] : []));
                warn(
                    entry,
                    ["triggers", tIndex],
                    `does what deal "${deal.id}" does (${shared.map(([outcome]) => outcome).join(", ")}) while both can run: the deal replaces it, so remove the trigger${briefs.length > 0 ? ` and the briefs written for it (${briefs.join(", ")})` : ""}`,
                );
            });
        });
    }
}

/** Hint ladders of goals and deals (schema 1.55, #652). */
function hintLadders(analysis: GameAnalysis, report: Report) {
    const { entries, itemNames } = analysis;
    const { error, warn } = report;
    const goalSolutionItems = solutionItemsByGoal(analysis);
    const checkHintLadder = (entry: GameObjectEntry, hintsPath: Path, hints: readonly HintStep[] | undefined, solutionItemIds: ReadonlySet<string>) => {
        if (!hints || hints.length === 0) return;
        const solutionNames = [...solutionItemIds]
            .map((id) => itemNames.get(id))
            .filter((name): name is string => name !== undefined && name.trim().length > 0);
        let prevSteps: number | undefined;
        let prevAsks: number | undefined;
        hints.forEach((step, i) => {
            if (step.after.steps !== undefined) {
                if (prevSteps !== undefined && step.after.steps < prevSteps) {
                    warn(
                        entry,
                        [...hintsPath, i, "after", "steps"],
                        `after.steps (${step.after.steps}) is less than an earlier hint step's (${prevSteps}); hint steps should be non-decreasing`,
                    );
                } else {
                    prevSteps = step.after.steps;
                }
            }
            if (step.after.asks !== undefined) {
                if (prevAsks !== undefined && step.after.asks < prevAsks) {
                    warn(
                        entry,
                        [...hintsPath, i, "after", "asks"],
                        `after.asks (${step.after.asks}) is less than an earlier hint step's (${prevAsks}); hint steps should be non-decreasing`,
                    );
                } else {
                    prevAsks = step.after.asks;
                }
            }
            const textPath: Path = [...hintsPath, i, "text"];
            if (!step.text.trim()) {
                error(entry, textPath, "hint text is empty");
                return;
            }
            if (/\d/.test(step.text)) {
                warn(entry, textPath, "contains digits; write hints in words, never as numbers");
            }
            // Owner decision (#1875): only the last hint step may name a solution item; earlier steps follow the qualities rule.
            if (i < hints.length - 1) {
                for (const itemName of solutionNames) {
                    if (mentionsName(step.text, itemName)) {
                        warn(entry, textPath, `names solution item "${itemName}"; only the last hint step may name the item`);
                    }
                }
            }
        });
    };
    for (const entry of entries) {
        if (entry.kind === "act") {
            for (const { goal, path } of goalTree(entry.object.goals)) {
                checkHintLadder(entry, [...path, "hints"], goal.hints, goalSolutionItems(goal.id));
            }
            continue;
        }
        if (entry.kind !== "character") continue;
        (entry.object.deals ?? []).forEach((deal, dIndex) => {
            const dealSolutionIds = new Set<string>([
                ...(deal.show ?? []),
                ...positiveConditionItems(deal.requires),
                ...(deal.reaches ? goalSolutionItems(deal.reaches) : []),
            ]);
            checkHintLadder(entry, ["deals", dIndex, "hints"], deal.hints, dealSolutionIds);
        });
    }
}

/** A hidden goal that shows only as a deal reaches it is never an objective the player can follow. */
function hiddenDealGoals({ entries, triggers, goals, opened, showsGoal }: GameAnalysis, { warn }: Report) {
    const givesReaching = (t: Trigger, id: string) => t.path[0] === "deals" && t.path[2] === "gives" && reachedBy(t.effects).includes(id);
    for (const entry of entries) {
        if (entry.kind !== "character") continue;
        (entry.object.deals ?? []).forEach((deal, i) => {
            for (const id of new Set(reachedBy(deal.gives.effects))) {
                const goal = goals.get(id);
                if (!goal?.hidden || opened(goal)) continue;
                if (triggers.some((t) => !givesReaching(t, id) && flatEffects(t.effects).some((e) => showsGoal(e, id)))) continue;
                warn(
                    entry,
                    deal.reaches === id ? ["deals", i, "reaches"] : ["deals", i, "gives", "effects"],
                    `goal ${id} is hidden and only a deal reaches it, so the player never sees it as an objective: add it in the deal's reveal`,
                );
            }
        });
    }
}

export const dealRules: Rule[] = [deals, hintLadders, hiddenDealGoals];
