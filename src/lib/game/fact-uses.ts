import { goalTree } from "@/lib/game/goal-tree";
import type { Condition, Effect, GameObjectEntry, Path } from "@/schemas/game-objects";

/**
 * Facts given away too early (Punland schema 1.68). A knowledge item's `mentions` are the words that
 * give it away; a text that says one, where the player may not know the fact yet, is reported.
 *
 * A text is safe when its own conditions make sure the fact is known: `{ known: <fact> }`, or a
 * condition that only ever comes to hold once it is, worked out from where the game sets it: a flag
 * set, a goal reached, an item given or picked up only where the fact is known (or learned in the
 * same place), an act after one with a goal that needs it. A text in the same place as a `learn` of
 * the fact is safe too: that is where the player finds it out. A character's chat sheet may say what
 * the character itself knows (`knows` the fact): it is how the player hears it.
 */

/** A place where effects run, as lint.ts finds them, with each effect's path. */
export interface EffectPlace {
    entry: GameObjectEntry;
    /** The room it is in, if any: a fact learned on entering the room is known there. */
    room?: string;
    when: Condition[];
    effects: Effect[];
    label: string;
    said: { effect: Effect; path: Path }[];
}

export interface EarlyFactUse {
    entry: GameObjectEntry;
    path: Path;
    message: string;
}

interface Fact {
    id: string;
    words: string[];
}

/** The giveaway words of `facts` that `text` says, as whole words, case ignored. */
export function wordsIn(text: string, facts: readonly Fact[]): { fact: string; word: string }[] {
    const found: { fact: string; word: string }[] = [];
    for (const fact of facts) {
        const word = fact.words.find((w) => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}($|[^\\p{L}\\p{N}])`, "iu").test(text));
        if (word !== undefined) found.push({ fact: fact.id, word });
    }
    return found;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

type Atom = string;
const atomOf = (c: Condition): Atom | undefined => {
    if ("flag" in c && (c.is === undefined || c.is === true)) return `flag:${c.flag}`;
    if ("goal" in c) return `goal:${c.goal}`;
    if ("has" in c) return `item:${c.has}`;
    if ("pickedUp" in c) return `item:${c.pickedUp}`;
    if ("act" in c) return `act:${c.act}`;
    return undefined;
};

/** Whether `effects` learn the fact, nested ones included. */
function learns(effects: readonly Effect[], fact: string): boolean {
    return effects.some(
        (e) =>
            ("learn" in e && e.learn === fact) ||
            ("compose" in e && e.onWritten !== undefined && learns(e.onWritten, fact)) ||
            ("connect" in e && e.onSolved !== undefined && learns(e.onSolved, fact)),
    );
}

/**
 * For one fact, whether a list of conditions makes sure it is known: a greatest fixed point over
 * the conditions the game sets, each implying the fact while every place that sets it does.
 */
function knowsFact(entries: GameObjectEntry[], places: readonly EffectPlace[], fact: string): (when: readonly Condition[], effects?: readonly Effect[], room?: string) => boolean {
    const setters = new Map<Atom, EffectPlace[]>();
    const add = (atom: Atom, place: EffectPlace) => setters.set(atom, [...(setters.get(atom) ?? []), place]);
    for (const place of places) {
        for (const { effect } of place.said) {
            if ("set" in effect && (effect.to === undefined || effect.to === true)) add(`flag:${effect.set}`, place);
            if ("reachGoal" in effect) add(`goal:${effect.reachGoal}`, place);
            if ("give" in effect) add(`item:${effect.give}`, place);
            if ("pickUp" in effect) add(`item:${effect.pickUp}`, place);
        }
    }
    const startItems = new Set(entries.flatMap((e) => (e.kind === "game" ? e.object.start.items : [])));
    const acts = entries.flatMap((e) => (e.kind === "act" ? [e.object] : []));
    const children = new Map(acts.flatMap((a) => goalTree(a.goals).map(({ goal }) => [goal.id, (goal.goals ?? []).map((g) => g.id)] as const)));

    const implies = new Map<Atom, boolean>();
    for (const atom of setters.keys()) implies.set(atom, !(atom.startsWith("item:") && startItems.has(atom.slice(5))));
    for (const id of children.keys()) if (!implies.has(`goal:${id}`)) implies.set(`goal:${id}`, true);

    // Rooms whose entering always learns it: anything there happens with the fact known.
    const learnedIn = new Set(
        entries.flatMap((e) => (e.kind === "room" && (e.object.onStart ?? []).some((r) => (r.when ?? []).length === 0 && learns(r.effects, fact)) ? [e.object.id] : [])),
    );
    const holds = (when: readonly Condition[], effects: readonly Effect[] = [], room?: string): boolean =>
        (room !== undefined && learnedIn.has(room)) || learns(effects, fact) || when.some((c) => ("known" in c && c.known === fact) || atomHolds(atomOf(c)));
    const atomHolds = (atom: Atom | undefined): boolean => {
        if (atom === undefined) return false;
        if (atom.startsWith("act:")) {
            // An act is played once every top goal of the acts before it is reached.
            const at = acts.findIndex((a) => a.id === atom.slice(4));
            return at > 0 && acts.slice(0, at).some((a) => a.goals.some((g) => implies.get(`goal:${g.id}`) === true));
        }
        return implies.get(atom) === true;
    };

    for (let changed = true; changed; ) {
        changed = false;
        for (const [atom, now] of implies) {
            if (!now) continue;
            const kids = atom.startsWith("goal:") ? (children.get(atom.slice(5)) ?? []) : [];
            const byKids = kids.some((k) => implies.get(`goal:${k}`) === true);
            const set = setters.get(atom) ?? [];
            const bySetters = set.every((p) => holds(p.when, p.effects, p.room));
            // Each way the game can make it hold must know the fact: all its sub-goals, or what sets it.
            const ways = [...(kids.length > 0 ? [byKids] : []), ...(set.length > 0 ? [bySetters] : [])];
            const next = ways.length > 0 && ways.every(Boolean);
            if (!next) {
                implies.set(atom, false);
                changed = true;
            }
        }
    }
    return holds;
}

/** Every text that says a fact's giveaway word where the player may not know the fact yet. */
export function earlyFactUses(entries: GameObjectEntry[], places: readonly EffectPlace[]): EarlyFactUse[] {
    const facts: Fact[] = entries.flatMap((e) => (e.kind === "knowledge" && (e.object.mentions ?? []).length > 0 ? [{ id: e.object.id, words: e.object.mentions ?? [] }] : []));
    if (facts.length === 0) return [];
    const knows = new Map(facts.map((f) => [f.id, knowsFact(entries, places, f.id)]));
    const uses: EarlyFactUse[] = [];
    const check = (entry: GameObjectEntry, path: Path, text: string, when: readonly Condition[], effects: readonly Effect[] = [], holder?: readonly string[], room?: string) => {
        for (const { fact, word } of wordsIn(text, facts)) {
            if (holder?.includes(fact)) continue;
            if (knows.get(fact)?.(when, effects, room)) continue;
            const quote = text.length > 60 ? `${text.slice(0, 57)}...` : text;
            uses.push({
                entry,
                path,
                message: `"${quote}" says "${word}", which gives away fact "${fact}", but can show before the player knows it: add { known: "${fact}" } to its conditions, or learn it there`,
            });
        }
    };

    for (const place of places) {
        for (const { effect, path } of place.said) {
            if ("say" in effect) check(place.entry, [...path, "say"], effect.say, place.when, place.effects, undefined, place.room);
            if ("caption" in effect) check(place.entry, [...path, "caption"], effect.caption, place.when, place.effects, undefined, place.room);
        }
    }
    const knowsOf = new Map(entries.flatMap((e) => (e.kind === "character" ? [[e.object.id, e.object.knows ?? []] as const] : [])));
    for (const entry of entries) {
        if (entry.kind === "room") {
            entry.object.hotspots.forEach((h, i) => {
                const present = h.presentWhen ?? [];
                if (h.name !== undefined) check(entry, ["hotspots", i, "name"], h.name, present, [], undefined, entry.object.id);
                h.names?.forEach((n, j) => check(entry, ["hotspots", i, "names", j, "name"], n.name, [...present, ...n.when], [], undefined, entry.object.id));
            });
        } else if (entry.kind === "item") {
            const has: Condition[] = [{ has: entry.object.id }];
            check(entry, ["name"], entry.object.name, has);
            check(entry, ["noUse"], entry.object.noUse, has);
        } else if (entry.kind === "character") {
            const own = entry.object.knows ?? [];
            (entry.object.briefs ?? []).forEach((b, i) => check(entry, ["briefs", i, "text"], b.text, b.when ?? [], [], own));
            (entry.object.situation ?? []).forEach((s, i) => check(entry, ["situation", i, "text"], s.text, s.when ?? [], [], own));
        } else if (entry.kind === "conversation") {
            const own = knowsOf.get(entry.object.character) ?? [];
            const learnsHere = entry.object.nodes.flatMap((n) => (n.type === "action" ? n.effects : n.type === "improv" ? n.outcomes.flatMap((o) => o.effects) : []));
            entry.object.nodes.forEach((node, n) => {
                const at: Path = ["nodes", n];
                if (node.type === "line") check(entry, [...at, "text"], node.text, [], learnsHere);
                else if (node.type === "choice") node.options.forEach((o, i) => check(entry, [...at, "options", i, "text"], o.text, o.when ?? [], learnsHere));
                else if (node.type === "improv") {
                    check(entry, [...at, "persona"], node.persona, [], [], own);
                    check(entry, [...at, "canned"], node.canned, [], [], own);
                    node.situation.forEach((p, i) => check(entry, [...at, "situation", i, "text"], p.text, p.when ?? [], [], own));
                    node.knows.forEach((p, i) => check(entry, [...at, "knows", i, "text"], p.text, p.when ?? [], [], own));
                    node.brief.forEach((p, i) => check(entry, [...at, "brief", i, "text"], p.text, p.when ?? [], [], own));
                    node.mustSay.forEach((p, i) => check(entry, [...at, "mustSay", i, "text"], p.text, p.when ?? [], [], own));
                }
            });
        } else if (entry.kind === "game") {
            (entry.object.says ?? []).forEach((line, i) => check(entry, ["says", i, "text"], line.text, line.when ?? []));
        }
    }
    return uses;
}
